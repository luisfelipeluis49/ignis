// Listener help (F4, 7.6, D-042) through the gateway against a real Postgres (skipped without
// DATABASE_URL, except in CI).
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { type Card, encodeFrame, FRAME_SOURCE } from "@ignis/contracts";
import pg from "pg";
import { FakeAsr, FakeAsrStream } from "../src/asr/fake.ts";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { FakeIntegrations } from "../src/integrations/fake.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import type { Job, Publisher } from "../src/workers/queue.ts";
import { Client, eventually, KEY, START, STOP, startGateway } from "./helpers.ts";
import { CIRCLE, LOOK, LOOK_ENTRY, SCRIPT } from "./listener-helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_${suffix}`;
const login = `ignis_test_app_${suffix}`;
const PASSWORD = "ignis_test_only";

function urlFor(db: string, user?: string): string {
  const url = new URL(adminUrl as string);
  url.pathname = `/${db}`;
  if (user) {
    url.username = user;
    url.password = PASSWORD;
  }
  return url.toString();
}

async function sql(url: string, text: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(text)).rows;
  } finally {
    await client.end();
  }
}

class SpyStream extends FakeAsrStream {
  isClosed = false;
  packets = 0;

  override async send(pcm16: Uint8Array): Promise<void> {
    this.packets++;
    return super.send(pcm16);
  }

  override async close(): Promise<void> {
    this.isClosed = true;
    return super.close();
  }
}

class SpyAsr extends FakeAsr {
  readonly streams: SpyStream[] = [];
  override async open(): Promise<FakeAsrStream> {
    const stream = new SpyStream();
    this.streams.push(stream);
    return stream;
  }
}

describe.skipIf(!enabled)("listener help through the gateway", () => {
  let storage: Storage;
  const calendar = new FakeIntegrations();
  const mic = new SpyAsr();
  const system = new SpyAsr();
  const jobs: Job[] = [];
  const queue: Publisher = {
    publish: async (job) => void jobs.push(job),
    subscribe: async () => {},
    close: async () => {},
  };
  const model = new ScriptedModel(SCRIPT);
  let gateway: Awaited<ReturnType<typeof startGateway>>;
  let boss: Scope;
  let ana: Scope & { email: string };
  let ben: Scope & { email: string };

  async function member(name: string) {
    const email = `${name}@acme.test`;
    const added = await storage.forCompany(boss).addMember({
      email,
      display_name: name,
      role: "member",
      native_language: "pt-BR",
      learning_language: "en",
    });
    const scope = { company_id: boss.company_id, user_id: added.user_id };
    const id = await storage.forCompany(scope).startIntegration("me", "google");
    const connection = `conn-${added.user_id}`;
    const { company_id } = scope;
    await storage.signIn.integrationEvent(id, company_id, added.user_id, connection, "connected");
    return { ...scope, email };
  }

  async function set(listener_help_enabled: boolean, listener_help_hours_cap: number | null) {
    const repo = storage.forCompany(boss);
    const settings = await repo.settings();
    await repo.saveSettings({ ...settings, listener_help_enabled, listener_help_hours_cap });
  }

  beforeAll(async () => {
    await sql(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await sql(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30 });
    const made = await createCompany(urlFor(database), {
      name: "acme",
      plan: "team",
      region: "sa-east-1",
      domains: ["acme.test"],
      admin: {
        email: "boss@acme.test",
        display_name: "boss",
        native_language: "pt-BR",
        learning_language: "en",
      },
    });
    boss = { company_id: made.company_id, user_id: made.user_id };
    ana = await member("ana");
    ben = await member("ben");
    await storage.forCompany(boss).addTerm({
      surface: "Zephyr",
      language: "en",
      kind: "product",
      meaning: "o novo sistema de cobrança",
      meaning_language: "pt-BR",
      source: "admin",
    });
    gateway = await startGateway("dev", undefined, {
      people: storagePeople(storage, "sa-east-1"),
      slow: { storage, queue },
      asr: mic,
      systemAsr: system,
      calendar,
      model,
      // Test data: nothing here approves an entry of the repository's catalogue.
      pragmatics: [LOOK_ENTRY],
    });
  }, 30_000);

  afterAll(async () => {
    await gateway?.close();
    await storage?.close();
    await sql(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await sql(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
  });

  async function join(person: Scope) {
    const { company_id, user_id } = person;
    const auth = signToken({ company_id, user_id, role: "member" }, KEY, "sa-east-1", "dev");
    const { session_id, stream_url } = await gateway.createSession(auth);
    const client = await Client.open(stream_url, auth);
    client.send(START());
    const state = (await client.next("session.state")).payload;
    const streams = {
      mic: mic.streams.at(-1) as FakeAsrStream,
      system: system.streams.at(-1) as FakeAsrStream,
    };
    const cards = () =>
      client.events.flatMap((e) => (e.type === "card.shown" ? [e.payload as Card] : []));
    const stop = async () => {
      client.send(STOP);
      await client.settled();
      client.socket.close();
    };
    return { client, session_id, state, streams, cards, stop };
  }

  const usage = () =>
    sql(urlFor(database), "SELECT user_id, meeting_id, seconds FROM listener_help_usage");

  it("is off unless the company enables it", async () => {
    const a = await join(ana);
    a.streams.system.inject("The Zephyr numbers are ready now.");
    a.streams.system.inject(CIRCLE);
    await Bun.sleep(150);
    expect(a.cards()).toEqual([]);
    expect(model.calls).toEqual([]);
    await a.stop();
    expect(await usage()).toEqual([]);
  });

  it("explains the glossary without a model, and counts the time without a meeting", async () => {
    await set(true, null);
    const a = await join(ana);
    expect(a.state.meeting_id).toBeNull();
    a.streams.system.inject("The Zephyr numbers are ready now.");
    await eventually(() => expect(a.cards().length).toBe(1));
    expect(a.cards()[0]).toMatchObject({
      kind: "listener_explain",
      signal: "term",
      meaning_source: "glossary",
      expression: "Zephyr",
      meaning: "o novo sistema de cobrança",
      tier: 1,
    });
    expect(model.calls).toEqual([]);
    // The gateway's clock is the test's.
    gateway.clock.now += 30_000;
    await a.stop();
    await eventually(async () => {
      const rows = await usage();
      expect(rows.map((r) => [r.user_id, r.meeting_id, r.seconds])).toEqual([
        [ana.user_id, a.session_id, 30],
      ]);
    });
    // Nothing was saved as a word: no learning proposal for the card.
    expect(jobs.filter((job) => job.type === "learning")).toEqual([]);
  });

  it("gives a colleague's idiom to the listener only, and splits the time", async () => {
    await set(true, 20);
    const start = Date.now() - 60_000;
    const event = {
      event_id: "evt-1",
      uid: "uid-1",
      occurrence_start: new Date(start).toISOString(),
      start,
      end: start + 3_600_000,
      title: "Sync",
      invitees: [ana.email, ben.email].map((email) => ({ email, declined: false })),
      owner_declined: false,
    };
    for (const person of [ana, ben]) {
      const own = event.invitees.map((i) => ({ ...i, self: i.email === person.email }));
      calendar.events.set(`conn-${person.user_id}`, [{ ...event, invitees: own }]);
    }
    const a = await join(ana);
    const b = await join(ben);
    b.streams.mic.inject(CIRCLE);
    await eventually(() => expect(a.cards().map((c) => c.expression)).toEqual(["circle back"]));
    expect(b.cards()).toEqual([]);
    gateway.clock.now += 60_000;
    await a.stop();
    await b.stop();
    const meeting = a.state.meeting_id as string;
    await eventually(async () => {
      const rows = (await usage()).filter((r) => r.meeting_id === meeting);
      // A minute with two on Ignis: half each. After Ana left, Ben had none of it alone.
      expect(Object.fromEntries(rows.map((r) => [r.user_id, r.seconds]))).toEqual({
        [ana.user_id]: 30,
        [ben.user_id]: 30,
      });
    });
    calendar.events.clear();
  }, 20_000);

  it("sends a misreading alert to the listener only, and saves no word", async () => {
    await set(true, null);
    jobs.length = 0;
    const a = await join(ana);
    a.streams.mic.inject(LOOK);
    a.streams.system.inject(LOOK);
    await eventually(() => expect(a.cards().length).toBe(1));
    expect(a.cards()[0]).toMatchObject({
      kind: "misread_alert",
      signal: "misread_risk",
      meaning_source: "catalogue",
      targets: [ana.user_id],
      meaning: "Muitas vezes não é um compromisso.",
    });
    expect(model.calls.filter((c) => c.task === "misread")).toHaveLength(1);
    await a.stop();
    await eventually(() => expect(jobs.some((job) => job.type === "intervention")).toBe(true));
    expect(jobs.filter((job) => job.type === "learning")).toEqual([]);
    const stopped = jobs.find((job) => job.type === "stopped");
    if (stopped?.type === "stopped") expect(stopped.words_needed).toEqual([]);
  });

  it("stops at the month's cap without opening system recognition", async () => {
    await set(true, 1);
    await storage
      .forCompany(ana)
      .addListenerTime({ meeting_id: newUuid(), seconds: 3600, sharedBy: 1 });
    const calls = model.calls.length;
    const openedSystemBefore = system.streams.length;
    const a = await join(ana);
    expect(system.streams.length).toBe(openedSystemBefore);

    // Client still streaming system audio frames and vad after cap gets no error spam.
    a.client.socket.send(encodeFrame(FRAME_SOURCE.system, 1, new Uint8Array([1, 2, 3])));
    a.client.send({ type: "vad", source: "system", speaking: true, at_ms: 0 });
    await a.client.settled();
    expect(system.streams.length).toBe(openedSystemBefore);
    expect(a.client.events.filter((e) => e.type === "error")).toEqual([]);

    // Microphone recognition continues working normally (suggest call only, zero listener calls).
    a.streams.mic.inject("I need to adiar my meeting tomorrow.");
    await eventually(() => expect(a.cards().map((c) => c.expression)).toEqual(["postpone"]));
    expect(
      model.calls.slice(calls).filter((c) => c.task === "explain" || c.task === "misread"),
    ).toEqual([]);
    await a.stop();
  });

  it("closes system recognition mid-session once the monthly cap runs out", async () => {
    await set(true, 1);
    await storage
      .forCompany(ben)
      .addListenerTime({ meeting_id: newUuid(), seconds: 3540, sharedBy: 1 });
    const openedSystemBefore = system.streams.length;
    const b = await join(ben);
    expect(system.streams.length).toBe(openedSystemBefore + 1);
    const systemStream = system.streams.at(-1) as SpyStream;
    expect(systemStream.isClosed).toBe(false);

    // Exhaust the remaining 60 seconds and send a system audio frame.
    gateway.clock.now += 65_000;
    const packetsBefore = systemStream.packets;
    b.client.socket.send(encodeFrame(FRAME_SOURCE.system, 1, new Uint8Array([1, 2, 3])));
    b.client.send({ type: "vad", source: "system", speaking: true, at_ms: 0 });
    await b.client.settled();

    expect(systemStream.isClosed).toBe(true);
    expect(systemStream.packets).toBe(packetsBefore);
    expect(system.streams.length).toBe(openedSystemBefore + 1);
    expect(b.client.events.filter((e) => e.type === "error")).toEqual([]);

    // Microphone recognition keeps running after system ASR shuts down.
    b.streams.mic.inject("I need to adiar my meeting tomorrow.");
    await eventually(() => expect(b.cards().map((c) => c.expression)).toEqual(["postpone"]));
    await b.stop();
  });
});
