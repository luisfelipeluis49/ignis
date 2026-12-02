// Listener help (F4, 7.6, D-042): its timing rules on the fast path alone, then through the
// gateway against a real Postgres (skipped without DATABASE_URL, except in CI).
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { type Card, encodeFrame, FRAME_SOURCE } from "@ignis/contracts";
import pg from "pg";
import { FakeAsr, FakeAsrStream } from "../src/asr/fake.ts";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { FastPath, type Heard } from "../src/gateway/fastpath.ts";
import { ListenerMeter } from "../src/gateway/listener.ts";
import { sessionPack } from "../src/gateway/participants.ts";
import { FakeIntegrations } from "../src/integrations/fake.ts";
import {
  DEFAULT_SETTINGS,
  type Intervention,
  type PragmaticEntry,
} from "../src/intelligence/index.ts";
import { type ScriptEntry, ScriptedModel } from "../src/models/scripted.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import type { Job, Publisher } from "../src/workers/queue.ts";
import { Client, eventually, KEY, START, STOP, startGateway } from "./helpers.ts";

const CIRCLE = "Let us circle back on this tomorrow.";
const CAKE = "The migration was a piece of cake.";
const SWAMPED = "I am totally swamped this week.";

const found = (text: string, expression: string, delay_ms = 0): ScriptEntry => ({
  text,
  explain: {
    answer: { expression, said: expression, meaning: "significado", plain: "plain words" },
    delay_ms,
    late: true,
  },
});

const LOOK = "Thanks for raising it, we'll look into it.";
const LOOK_ENTRY: PragmaticEntry = {
  id: "test-look",
  language: "en",
  pattern: "we'll look into it",
  expression: "we'll look into it",
  intended_meaning: { "pt-BR": "Muitas vezes não é um compromisso." },
  misread_meaning: { en: "It can be read as a commitment." },
  example: "We'll look into it.",
  status: "approved",
  reviewed_by: "test data",
  version: 1,
};

const SCRIPT = [
  { text: LOOK, misread: { answer: { match: 0, confidence: 0.9 } } },
  found(CIRCLE, "circle back"),
  found(CAKE, "piece of cake"),
  found(SWAMPED, "swamped"),
];

describe("listener help on the fast path", () => {
  const person = {
    user_id: "usr_ana",
    display_name: "Ana",
    native_language: "pt-BR",
    learning_language: "en",
  } as const;

  function path(script = SCRIPT, settings = {}) {
    const model = new ScriptedModel(script);
    const cards: Card[] = [];
    const cleared: string[] = [];
    const records: Intervention[] = [];
    const fast = new FastPath({
      sessionId: "ses_1",
      userId: person.user_id,
      profile: "team",
      pack: sessionPack("cmp", "ses_1", person, []),
      model,
      settings: {
        ...DEFAULT_SETTINGS,
        listener_deadline_ms: 200,
        listener_min_gap_ms: 100,
        card_ttl_ms: 100,
        ...settings,
      },
      log: () => {},
      emit: (event) => {
        if (event.type === "card.shown") cards.push(event.payload as Card);
        if (event.type === "card.cleared") cleared.push("cleared");
      },
      shown: new Set(),
      recorded: (record) => records.push(record),
    });
    fast.listen(() => true);
    let n = 0;
    const hear = (text: string, source: "mic" | "system" = "system", extra: Partial<Heard> = {}) =>
      fast.hear({
        line: {
          segment_id: `seg_${++n}`,
          speaker:
            source === "mic"
              ? { user_id: person.user_id, label: "Ana" }
              : { user_id: null, label: "Other speaker 1" },
          text,
          language: "en",
          at: new Date().toISOString(),
          final: true,
        },
        source,
        words: [],
        ago: () => undefined,
        ...extra,
      });
    const expressions = () => cards.map((card) => card.expression);
    return { fast, model, cards, cleared, records, hear, expressions };
  }

  it("explains somebody else's sentence once, with a gap, and never the user's own", async () => {
    const p = path();
    p.hear(CIRCLE, "mic");
    p.hear(CIRCLE, "system", { helped: true });
    await Bun.sleep(20);
    expect(p.model.calls).toEqual([]);
    p.hear(CIRCLE);
    await eventually(() => expect(p.expressions()).toEqual(["circle back"]));
    expect(p.cards[0]).toMatchObject({
      kind: "listener_explain",
      signal: "idiom",
      meaning_source: "model",
      targets: [person.user_id],
      said: null,
    });
    // Within the gap and within the deadline: it waits, then shows.
    p.hear(CAKE);
    await Bun.sleep(30);
    expect(p.expressions()).toEqual(["circle back"]);
    await eventually(() => expect(p.expressions()).toEqual(["circle back", "piece of cake"]));
    await Bun.sleep(150);
    p.hear(CIRCLE);
    await Bun.sleep(30);
    expect(p.expressions().length).toBe(2);
    p.fast.close();
  });

  it("drops a card the gap would make late, without asking the model", async () => {
    const p = path(SCRIPT, { listener_min_gap_ms: 8000 });
    p.hear(CIRCLE);
    await eventually(() => expect(p.cards.length).toBe(1));
    p.hear(CAKE);
    await Bun.sleep(30);
    expect(p.model.calls.length).toBe(1);
    expect(p.cards.length).toBe(1);
    p.fast.close();
  });

  it("drops an answer that comes after the deadline", async () => {
    const p = path([found(CIRCLE, "circle back", 80)], { listener_deadline_ms: 40 });
    p.hear(CIRCLE);
    await eventually(() => expect(p.records.length).toBe(1));
    expect(p.records[0]).toMatchObject({ shown: false, dropped_reason: "late_drop", card: null });
    expect(p.cards).toEqual([]);
    p.fast.close();
  });

  it("waits for a word hint to leave the screen, or drops", async () => {
    const SWITCH = "I need to adiar my meeting tomorrow.";
    const waits = path();
    waits.hear(SWITCH, "mic");
    waits.hear(CIRCLE);
    await Bun.sleep(40);
    expect(waits.expressions()).toEqual(["postpone"]);
    await eventually(() => expect(waits.expressions()).toEqual(["postpone", "circle back"]));
    waits.fast.close();

    const drops = path(SCRIPT, { card_ttl_ms: 1000 });
    drops.hear(SWITCH, "mic");
    drops.hear(CIRCLE);
    await eventually(() => expect(drops.records.length).toBe(2));
    expect(drops.records[1]).toMatchObject({ kind: "listener_explain", shown: false });
    expect(drops.expressions()).toEqual(["postpone"]);
    drops.fast.close();
  });

  it("clears a listener card when a word hint arrives, and says nothing when off", async () => {
    const p = path(SCRIPT, { card_ttl_ms: 5000 });
    p.hear(CIRCLE);
    await eventually(() => expect(p.cards.length).toBe(1));
    p.hear("I need to adiar my meeting tomorrow.", "mic");
    expect(p.cleared.length).toBe(1);
    expect(p.expressions()).toEqual(["circle back", "postpone"]);
    p.fast.close();

    const off = path();
    off.fast.listen(() => false);
    off.hear(CIRCLE);
    await Bun.sleep(30);
    expect(off.model.calls).toEqual([]);
    off.fast.close();
  });

  it("splits time by who shares it and stops at what is left", () => {
    let now = 0;
    const saved: number[] = [];
    const meter = new ListenerMeter({
      leftSeconds: 100,
      sharedBy: 1,
      now: () => now,
      save: (seconds) => saved.push(seconds),
    });
    now = 40_000;
    meter.share(2);
    now = 80_000;
    expect(meter.left()).toBe(true);
    meter.flush();
    now = 500_000;
    expect(meter.left()).toBe(false);
    meter.stop();
    meter.stop();
    expect(saved).toEqual([60, 40]);
  });
});

// ---------------------------------------------------------------------------------------------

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
