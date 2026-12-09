import { expect } from "bun:test";
import {
  encodeFrame,
  type FrameSourceByte,
  validateSharedTranscriptConsent,
} from "@ignis/contracts";
import OpusScript from "opusscript";
import pg from "pg";
import { FakeAsr, FakeAsrStream } from "../src/asr/fake.ts";
import { signToken } from "../src/auth.ts";
import { TRANSCRIPT_CONSENT_VERSION } from "../src/consent-text.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { loud } from "../src/gateway/meetings.ts";
import type { CalendarEvent } from "../src/integrations/calendar.ts";
import { FakeIntegrations } from "../src/integrations/fake.ts";
import type { PragmaticEntry } from "../src/intelligence/pragmatics.ts";
import type { SessionPack } from "../src/memory/pack.ts";
import type { PackStore } from "../src/memory/packstore.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { newUuid, openStorage, type Scope } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import type { Job, Publisher } from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { Client, KEY, START, STOP, startGateway } from "./helpers.ts";

export const MINUTE = 60_000;

export function event(emails: string[], change: Partial<CalendarEvent> = {}): CalendarEvent {
  const start = Date.now() - 5 * MINUTE;
  return {
    event_id: "evt-1",
    uid: "uid-1@calendar.test",
    occurrence_start: new Date(start).toISOString(),
    start,
    end: start + 60 * MINUTE,
    title: "Roadmap with Zephyr",
    invitees: emails.map((email) => ({ email, declined: false })),
    owner_declined: false,
    ...change,
  };
}

/** The copy read from `email`'s own calendar. */
export const seenBy = (e: CalendarEvent, email: string): CalendarEvent => ({
  ...e,
  invitees: e.invitees.map((i) => ({ ...i, self: i.email === email })),
});

export const adminUrl = process.env.DATABASE_URL;
export const meetingsPgEnabled = Boolean(adminUrl) || process.env.CI === "true";

/** What one recogniser stream was given, and how much of it was voice. */
export class Spy extends FakeAsrStream {
  voiced = 0;
  override async send(pcm: Uint8Array): Promise<void> {
    if (loud(pcm)) this.voiced++;
    await super.send(pcm);
  }
}

export class SpyAsr extends FakeAsr {
  readonly streams: Spy[] = [];
  readonly keyterms: string[][] = [];
  override async open(_pair: string, keyterms: string[]): Promise<Spy> {
    const stream = new Spy();
    this.streams.push(stream);
    this.keyterms.push(keyterms);
    return stream;
  }
}

/** 20 ms packets of a loud tone. */
export function tone(count: number): Uint8Array[] {
  const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  const pcm = Buffer.alloc(640);
  const packets = Array.from({ length: count }, (_, n) => {
    for (let i = 0; i < 320; i++)
      pcm.writeInt16LE(
        Math.round(9000 * Math.sin((2 * Math.PI * 440 * (n * 320 + i)) / 16000)),
        i * 2,
      );
    return new Uint8Array(encoder.encode(pcm, 320));
  });
  encoder.delete();
  return packets;
}

export interface MeetingPerson extends Scope {
  email: string;
  connection: string;
}

export async function createMeetingsHarness(prefix: string) {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_test_${prefix}_${suffix}`;
  const login = `ignis_test_${prefix}_app_${suffix}`;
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

  const calendar = new FakeIntegrations();
  const mic = new SpyAsr();
  const system = new SpyAsr();
  const jobs: Job[] = [];
  const queue: Publisher = {
    publish: async (job) => void jobs.push(job),
    subscribe: async () => {},
    close: async () => {},
  };
  const saved = new Map<string, SessionPack>();
  const packs: PackStore = {
    save: async (company, session, pack) => void saved.set(`${company}:${session}`, pack),
    remove: async (company, session) => void saved.delete(`${company}:${session}`),
    close: async () => {},
  };

  await sql(adminUrl as string, `CREATE DATABASE ${database}`);
  await migrate(urlFor(database));
  await sql(
    adminUrl as string,
    `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
  );
  const storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30 });

  async function connected(scope: Scope, email: string): Promise<MeetingPerson> {
    const connection = `conn-${scope.user_id}`;
    const id = await storage.forCompany(scope).startIntegration("me", "google");
    const { company_id, user_id } = scope;
    await storage.signIn.integrationEvent(id, company_id, user_id, connection, "connected");
    return { ...scope, email, connection };
  }

  async function member(boss: Scope, name: string, domain: string): Promise<MeetingPerson> {
    const added = await storage.forCompany(boss).addMember({
      email: `${name}@${domain}`,
      display_name: name,
      role: "member",
      native_language: "pt-BR",
      learning_language: "en",
    });
    return connected({ company_id: boss.company_id, user_id: added.user_id }, `${name}@${domain}`);
  }

  async function company(name: string): Promise<Scope> {
    const made = await createCompany(urlFor(database), {
      name,
      plan: "team",
      region: "sa-east-1",
      domains: [`${name}.test`],
      admin: {
        email: `boss@${name}.test`,
        display_name: "boss",
        native_language: "pt-BR",
        learning_language: "en",
      },
    });
    return { company_id: made.company_id, user_id: made.user_id };
  }

  const acme = await company("acme");
  const globex = await company("globex");
  const ana = await member(acme, "ana", "acme.test");
  const ben = await member(acme, "ben", "acme.test");
  const eve = await member(acme, "eve", "acme.test");
  const gil = await member(globex, "gil", "globex.test");
  await storage.forCompany(acme).addTerm({
    surface: "Zephyr",
    language: "en",
    kind: "product",
    meaning: "the new billing system",
    meaning_language: "en",
    source: "admin",
  });
  const gateway = await startGateway("dev", undefined, {
    people: storagePeople(storage, "sa-east-1"),
    slow: { storage, queue },
    asr: mic,
    systemAsr: system,
    calendar,
    packs,
    model: new ScriptedModel([
      {
        text: "Sorry, what do you mean?",
        judge: {
          answer: {
            intervene: true,
            signal: "not_understood",
            expression: "budget",
            meaning: "orçamento",
            language: "en",
            confidence: 0.9,
          },
        },
      },
    ]),
  });

  async function join(person: MeetingPerson, hint: string | null = null) {
    const { company_id, user_id } = person;
    const auth = signToken({ company_id, user_id, role: "member" }, KEY, "sa-east-1", "dev");
    const { session_id, stream_url } = await gateway.createSession(auth);
    const client = await Client.open(stream_url, auth);
    const start = START();
    if (start.type === "session.start") start.meeting_hint.calendar_event_id = hint;
    client.send(start);
    const state = (await client.next("session.state")).payload;
    const streams = { mic: mic.streams.at(-1) as Spy, system: system.streams.at(-1) as Spy };
    let sequence = 0;
    const say = async (source: FrameSourceByte, packets = tone(10)) => {
      for (const packet of packets) client.socket.send(encodeFrame(source, ++sequence, packet));
      await client.settled();
    };
    const stop = async () => {
      client.send(STOP);
      await client.settled();
      client.socket.close();
    };
    return { client, session_id, state, streams, say, stop, keyterms: mic.keyterms.at(-1) ?? [] };
  }

  const invite = (evt: CalendarEvent, ...people: MeetingPerson[]) => {
    for (const person of people)
      calendar.events.set(person.connection, [seenBy(evt, person.email)]);
  };
  const onIgnis = (state: { participants: { user_id: string; on_ignis: boolean }[] }) =>
    state.participants.filter((p) => p.on_ignis).map((p) => p.user_id);
  const lines = (client: Client) => client.events.filter((e) => e.type === "transcript.line");
  /** Past the hangover of anything said before. */
  const quiet = () => Bun.sleep(900);

  let catalogue: PragmaticEntry[] = [];
  const setCatalogue = (entries: PragmaticEntry[]) => {
    catalogue = entries;
  };
  const handle = () => {
    const model = new ScriptedModel([]);
    const run = slowPath({ storage, model, log: () => {}, pragmatics: catalogue });
    return (job: Job) => run(job, async () => {});
  };
  /** The slow path takes what the gateway has queued so far. */
  const drain = async () => {
    await Bun.sleep(150);
    for (const job of jobs.splice(0)) await handle()(job);
  };
  const consent = async (person: MeetingPerson, granted: boolean) => {
    const auth = signToken({ ...person, role: "member" }, KEY, "sa-east-1", "dev");
    const response = await fetch(`${gateway.base}/v1/me/consents/shared_transcript`, {
      method: "PUT",
      headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
      body: JSON.stringify({ granted, text_version: TRANSCRIPT_CONSENT_VERSION }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(validateSharedTranscriptConsent(body)).toBe(true);
  };
  /** What the database lets this person read of a meeting. */
  async function reads(scope: Scope, meeting: string) {
    const client = new pg.Client({ connectionString: urlFor(database, login) });
    await client.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.company_id', $1, true), set_config('app.user_id', $2, true)",
        [scope.company_id, scope.user_id],
      );
      const found = await client.query(
        `SELECT user_id, text, extract(epoch FROM expires_at - at) / 86400 AS days
           FROM shared_lines WHERE meeting_id = $1 ORDER BY at, segment_id`,
        [meeting],
      );
      await client.query("ROLLBACK");
      return found.rows as { user_id: string | null; text: string; days: string }[];
    } finally {
      await client.end();
    }
  }
  const all = (meeting: string) =>
    sql(urlFor(database), `SELECT user_id, text FROM shared_lines WHERE meeting_id = '${meeting}'`);

  /** Ana and Ben in a meeting; each says a sentence, and somebody on Ben's call does. */
  async function meet(
    uid: string,
    check: (a: Client, b: Client) => Promise<void> = async () => {},
  ) {
    invite(event([ana.email, ben.email], { uid }), ana, ben);
    const a = await join(ana);
    const b = await join(ben);
    // Past the grace for clocks, and the two seconds one marker covers.
    a.streams.mic.inject("We ship the invoices on Friday.");
    await Bun.sleep(2100);
    b.streams.mic.inject("My private budget worry.");
    await Bun.sleep(2100);
    b.streams.system.inject("The client says no.");
    await drain();
    await check(a.client, b.client);
    await a.stop();
    await b.stop();
    await quiet();
    await drain();
    return a.state.meeting_id as string;
  }

  return {
    database,
    urlFor,
    sql,
    storage,
    calendar,
    mic,
    system,
    jobs,
    queue,
    saved,
    gateway,
    acme,
    globex,
    ana,
    ben,
    eve,
    gil,
    join,
    invite,
    onIgnis,
    lines,
    quiet,
    setCatalogue,
    drain,
    consent,
    reads,
    all,
    meet,
    close: async () => {
      await gateway?.close();
      await storage?.close();
      await sql(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await sql(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
    },
  };
}

export type MeetingsHarness = Awaited<ReturnType<typeof createMeetingsHarness>>;
