// Calendar, context packs and meeting grouping (AGENTS.md 9.1, 9.4, D-038, D-039): the calendar
// readers and the resolver on their own; grouping through the gateway against a real Postgres,
// with real Opus frames. Skipped without DATABASE_URL, except in CI. Nothing leaves this machine.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  encodeFrame,
  FRAME_SOURCE,
  type FrameSourceByte,
  type SharedTranscript,
  validateMeetingsPage,
  validateSharedTranscript,
  validateSharedTranscriptConsent,
} from "@ignis/contracts";
import { Redis } from "iovalkey";
import OpusScript from "opusscript";
import pg from "pg";
import { FakeAsr, FakeAsrStream } from "../src/asr/fake.ts";
import { signToken } from "../src/auth.ts";
import { TRANSCRIPT_CONSENT_VERSION } from "../src/consent-text.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { loud } from "../src/gateway/meetings.ts";
import { type CalendarEvent, eventsRequest, parseEvents } from "../src/integrations/calendar.ts";
import { FakeIntegrations } from "../src/integrations/fake.ts";
import { Nango } from "../src/integrations/nango.ts";
import type { PragmaticEntry } from "../src/intelligence/pragmatics.ts";
import { meetingKey, nextMeetingStart, resolveMeeting } from "../src/memory/meeting.ts";
import type { SessionPack } from "../src/memory/pack.ts";
import { compilePack, MAX_CARD_KEYTERMS, MAX_KEYTERMS } from "../src/memory/pack.ts";
import { type PackStore, packKey, valkeyPackStore } from "../src/memory/packstore.ts";
import type { WordCard } from "../src/memory/types.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import type { ModelPort } from "../src/models/types.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import type { Job, Publisher } from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { Client, eventually, KEY, START, STOP, startGateway } from "./helpers.ts";

const MINUTE = 60_000;

function event(emails: string[], change: Partial<CalendarEvent> = {}): CalendarEvent {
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
const seenBy = (e: CalendarEvent, email: string): CalendarEvent => ({
  ...e,
  invitees: e.invitees.map((i) => ({ ...i, self: i.email === email })),
});

describe("the calendar readers", () => {
  it("reads Google events, keyed by the series' start, without all-day or cancelled ones", () => {
    const at = { dateTime: "2026-11-26T10:00:00-03:00" };
    const item = {
      id: "a_1",
      iCalUID: "u@google.com",
      summary: "Planning",
      start: { dateTime: "2026-11-26T11:00:00-03:00" },
      originalStartTime: at,
      end: { dateTime: "2026-11-26T12:00:00-03:00" },
      attendees: [
        { email: "Ana@Acme.test", self: true, responseStatus: "declined" },
        { email: "room@resource.test", resource: true },
      ],
      organizer: { email: "ben@acme.test" },
    };
    const answer = {
      items: [item, { ...item, status: "cancelled" }, { ...item, start: { date: "2026-11-26" } }],
    };
    const [first, ...rest] = parseEvents("google", answer);
    // The moved all-day one keeps its original start but has no time of day.
    expect(rest).toEqual([]);
    expect(first).toMatchObject({
      uid: "u@google.com",
      occurrence_start: "2026-11-26T13:00:00.000Z",
      owner_declined: true,
      invitees: [
        { email: "ana@acme.test", declined: true, self: true },
        { email: "ben@acme.test", declined: false },
      ],
    });
    const organized = { ...item, attendees: [], organizer: { email: "ana@acme.test", self: true } };
    expect(parseEvents("google", { items: [organized] })[0]?.invitees).toEqual([
      { email: "ana@acme.test", declined: false, self: true },
    ]);
  });

  it("reads Microsoft times without an offset as UTC", () => {
    const item = {
      id: "m1",
      iCalUId: "040000008200E000",
      subject: "Planning",
      start: { dateTime: "2026-11-26T13:00:00.0000000", timeZone: "UTC" },
      end: { dateTime: "2026-11-26T14:00:00.0000000", timeZone: "UTC" },
      attendees: [{ emailAddress: { address: "ana@acme.test" }, status: { response: "none" } }],
      organizer: { emailAddress: { address: "ben@acme.test" } },
    };
    const answer = { value: [item, { ...item, isCancelled: true }, { ...item, isAllDay: true }] };
    const found = parseEvents("microsoft", answer);
    expect(found.length).toBe(1);
    expect(found[0]?.start).toBe(Date.parse("2026-11-26T13:00:00Z"));
    expect(found[0]?.invitees.map((i) => i.email)).toEqual(["ana@acme.test", "ben@acme.test"]);
    // Without the calendar's owner nobody is.
    expect(found[0]?.invitees.some((i) => i.self)).toBe(false);
    const owned = parseEvents("microsoft", answer, "ben@acme.test")[0]?.invitees;
    expect(owned?.filter((i) => i.self).map((i) => i.email)).toEqual(["ben@acme.test"]);
    const booked = parseEvents("google", {
      items: [
        {
          iCalUID: "r@google.com",
          start: { dateTime: "2026-11-26T13:00:00Z" },
          end: { dateTime: "2026-11-26T14:00:00Z" },
          location: "Atlantic, 2nd floor",
          attendees: [
            { email: "r@resource.test", resource: true, displayName: "HQ-Pacific (8)" },
            {
              email: "s@resource.test",
              resource: true,
              displayName: "Indian",
              responseStatus: "declined",
            },
          ],
        },
      ],
    });
    expect(booked[0]?.places).toEqual(["Atlantic", "2nd floor", "HQ-Pacific (8)"]);
    const at = { dateTime: "2026-11-26T13:00:00", timeZone: "UTC" };
    const resource = (name: string, response: string) => ({
      type: "resource",
      emailAddress: { address: `${name}@resource.test`, name },
      status: { response },
    });
    const [graph] = parseEvents("microsoft", {
      value: [
        {
          iCalUId: "m",
          start: at,
          end: { ...at, dateTime: "2026-11-26T14:00:00" },
          location: { displayName: "Atlantic; Pacific" },
          locations: [{ displayName: "Arctic" }],
          attendees: [resource("Indian", "accepted"), resource("Southern", "declined")],
        },
      ],
    });
    expect(graph?.places).toEqual(["Atlantic", "Pacific", "Arctic", "Indian"]);
  });

  it("asks through the integration service's proxy", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const nango = new Nango({
      secretKey: "k",
      webhookKey: null,
      integrations: { google: "google-calendar", microsoft: "outlook", slack: "slack" },
      fetch: async (url, init) => {
        calls.push({ url, headers: init.headers as Record<string, string> });
        return Response.json({ items: [], value: [] });
      },
    });
    const from = new Date("2026-11-26T10:00:00Z");
    await nango.calendarEvents("conn", "google", from, new Date(from.getTime() + MINUTE));
    await nango.calendarEvents("conn", "microsoft", from, new Date(from.getTime() + MINUTE));
    expect(calls[0]?.url).toStartWith(
      "https://api.nango.dev/proxy/calendar/v3/calendars/primary/events?singleEvents=true",
    );
    expect(calls[1]?.url).toStartWith("https://api.nango.dev/proxy/v1.0/me/calendarView?");
    expect(calls[1]?.headers["provider-config-key"]).toBe("outlook");
    expect(calls[0]?.headers["connection-id"]).toBe("conn");
    expect(calls[2]?.url).toBe("https://api.nango.dev/proxy/v1.0/me/calendar?$select=owner");
    expect(calls.length).toBe(3);
    expect(eventsRequest("google", from, from)).toContain("iCalUID");
  });
});

describe("the resolver", () => {
  const me = "ana@acme.test";
  const own = (e: CalendarEvent) => ({ event: e, own: true });

  it("takes only an event the person is invited to, whatever the hint names", () => {
    const mine = seenBy(event([me]), me);
    const theirs = event(["ben@acme.test"], { event_id: "evt-2", uid: "uid-2" });
    const found = [own(mine), { event: theirs, own: false }];
    expect(resolveMeeting(found, me, "evt-2", Date.now())).toBe(mine);
    expect(resolveMeeting(found, me, "uid-2", Date.now())).toBe(mine);
    expect(resolveMeeting([{ event: theirs, own: false }], me, "evt-2", Date.now())).toBeNull();
    const declined = seenBy(event([me], { owner_declined: true }), me);
    expect(resolveMeeting([own(declined)], me, null, Date.now())).toBeNull();
    const over = seenBy(event([me], { end: Date.now() - 1 }), me);
    expect(resolveMeeting([own(over)], me, null, Date.now())).toBeNull();
  });

  it("takes from a person's own calendar only an event that names its owner as them", () => {
    // A calendar of another address, listing them and a colleague.
    const foreign = seenBy(event([me, "x@else.test", "ben@acme.test"]), "x@else.test");
    expect(resolveMeeting([own(foreign)], me, "evt-1", Date.now())).toBeNull();
    // The team's calendar is not theirs: an invitation is enough.
    expect(resolveMeeting([{ event: foreign, own: false }], me, null, Date.now())).toBe(foreign);
  });

  it("does not guess between two meetings held now, and lets the hint choose", () => {
    const one = seenBy(event([me]), me);
    const two = seenBy(event([me], { event_id: "evt-2", uid: "uid-2" }), me);
    const found = [own(one), own(two)];
    expect(resolveMeeting(found, me, null, Date.now())).toBeNull();
    expect(resolveMeeting(found, me, "evt-2", Date.now())).toBe(two);
    const next = seenBy(event([me], { uid: "uid-3", start: Date.now() + 10 * MINUTE }), me);
    expect(resolveMeeting([own(one), own(next)], me, null, Date.now())).toBe(one);
  });

  it("keys a meeting by company, iCalUID and occurrence", () => {
    const e = event([me]);
    expect(meetingKey("a", e)).toBe(meetingKey("a", { ...e, event_id: "other" }));
    expect(meetingKey("a", e)).not.toBe(meetingKey("b", e));
    expect(meetingKey("a", e)).not.toBe(
      meetingKey("a", { ...e, occurrence_start: "2027-01-01T00:00:00.000Z" }),
    );
  });

  it("gives at most 100 keyterms: the title's and the people, then the most used", () => {
    const terms = Array.from({ length: 150 }, (_, i) => ({
      term_id: `t${i}`,
      surface: i === 149 ? "Zephyr" : `term${i}`,
      language: "en" as const,
      kind: "product" as const,
      status: "approved" as const,
      meaning: "m",
      meaning_language: "en" as const,
      plain: null,
    }));
    const compiled = compilePack({
      company_id: "c",
      session_id: "s",
      participants: [
        {
          user_id: "u",
          display_name: "Ana",
          native_language: "pt-BR",
          learning_language: "en",
          on_ignis: true,
        },
      ],
      terms,
      uses: new Map([["t120", 7]]),
      title: "Roadmap with Zephyr",
      cards: [],
    });
    expect(compiled.keyterms.length).toBe(MAX_KEYTERMS);
    expect(compiled.keyterms.slice(0, 4)).toEqual(["Ignis", "Zephyr", "Ana", "term120"]);
    expect(compiled.pack.terms.length).toBe(150);
  });

  it("includes up to MAX_CARD_KEYTERMS recent single-word card meanings after priority keyterms", () => {
    const card = (id: number, meaning: string | null, minute: number): WordCard => ({
      learning_event_id: `le_${id}`,
      user_id: "u",
      language: "en",
      expression: `expr-${id}`,
      meaning: meaning as unknown as string,
      first_signal: "code_switch",
      learning_state: "DISCOVERED",
      state_history: [
        {
          learning_state: "DISCOVERED",
          at: `2026-11-26T10:${String(minute).padStart(2, "0")}:00Z`,
        },
      ],
      moments: 1,
      moment_segments: [`seg_${id}`],
      last_moment_at: `2026-11-26T10:${String(minute).padStart(2, "0")}:00Z`,
    });
    const terms = Array.from({ length: 120 }, (_, i) => ({
      term_id: `t${i}`,
      surface: i === 119 ? "Zephyr" : `term${i}`,
      language: "en" as const,
      kind: "product" as const,
      status: "approved" as const,
      meaning: "m",
      meaning_language: "en" as const,
      plain: null,
    }));
    const compiled = compilePack({
      company_id: "c",
      session_id: "s",
      participants: [
        {
          user_id: "u",
          display_name: "Ana",
          native_language: "pt-BR",
          learning_language: "en",
          on_ignis: true,
        },
      ],
      terms,
      uses: new Map([["t80", 5]]),
      title: "Roadmap with Zephyr",
      cards: [
        card(1, "antigo", 1),
        card(2, "orçamento", 20),
        card(3, "Orçamento", 19),
        card(4, "linha do tempo", 18),
        card(5, null, 17),
        card(6, "  adiar  ", 16),
        card(7, "ana", 15),
        card(8, "zephyr", 14),
        card(9, "ignis", 13),
        card(10, "pré-venda", 12),
        card(11, "planilha", 11),
        card(12, "desconto", 10),
        card(13, "prazo", 9),
        card(14, "escopo", 8),
        card(15, "entrega", 7),
        card(16, "reunião", 6),
        card(17, "contrato", 5),
        card(18, "proposta", 4),
      ],
    });
    expect(compiled.keyterms.length).toBe(MAX_KEYTERMS);
    expect(compiled.keyterms.slice(0, 3)).toEqual(["Ignis", "Zephyr", "Ana"]);
    const expectedCards = [
      "orçamento",
      "adiar",
      "pré-venda",
      "planilha",
      "desconto",
      "prazo",
      "escopo",
      "entrega",
      "reunião",
      "contrato",
    ];
    expect(expectedCards.length).toBe(MAX_CARD_KEYTERMS);
    expect(compiled.keyterms.slice(3, 3 + MAX_CARD_KEYTERMS)).toEqual(expectedCards);
    expect(compiled.keyterms[3 + MAX_CARD_KEYTERMS]).toBe("term80");
    expect(compiled.keyterms).not.toContain("linha do tempo");
    expect(compiled.keyterms).not.toContain("Orçamento");
    expect(compiled.keyterms).not.toContain("proposta");
    expect(compiled.keyterms).not.toContain("antigo");
  });
});

// ---------------------------------------------------------------------------------------------
// Through the gateway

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

/** What one recogniser stream was given, and how much of it was voice. */
class Spy extends FakeAsrStream {
  voiced = 0;
  override async send(pcm: Uint8Array): Promise<void> {
    if (loud(pcm)) this.voiced++;
    await super.send(pcm);
  }
}

class SpyAsr extends FakeAsr {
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
function tone(count: number): Uint8Array[] {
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

describe.skipIf(!enabled)("meetings through the gateway", () => {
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
  const saved = new Map<string, SessionPack>();
  const packs: PackStore = {
    save: async (company, session, pack) => void saved.set(`${company}:${session}`, pack),
    remove: async (company, session) => void saved.delete(`${company}:${session}`),
    close: async () => {},
  };
  let gateway: Awaited<ReturnType<typeof startGateway>>;
  let acme: Scope;
  let globex: Scope;

  interface Person extends Scope {
    email: string;
    connection: string;
  }
  let ana: Person;
  let ben: Person;
  let eve: Person;
  let gil: Person;

  async function connected(scope: Scope, email: string): Promise<Person> {
    const connection = `conn-${scope.user_id}`;
    const id = await storage.forCompany(scope).startIntegration("me", "google");
    const { company_id, user_id } = scope;
    await storage.signIn.integrationEvent(id, company_id, user_id, connection, "connected");
    return { ...scope, email, connection };
  }

  async function member(boss: Scope, name: string, domain: string): Promise<Person> {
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

  beforeAll(async () => {
    await sql(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await sql(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30 });
    acme = await company("acme");
    globex = await company("globex");
    ana = await member(acme, "ana", "acme.test");
    ben = await member(acme, "ben", "acme.test");
    eve = await member(acme, "eve", "acme.test");
    gil = await member(globex, "gil", "globex.test");
    await storage.forCompany(acme).addTerm({
      surface: "Zephyr",
      language: "en",
      kind: "product",
      meaning: "the new billing system",
      meaning_language: "en",
      source: "admin",
    });
    gateway = await startGateway("dev", undefined, {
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
  }, 30_000);

  afterAll(async () => {
    await gateway?.close();
    await storage?.close();
    await sql(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await sql(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
  });

  /** A started meeting session with its own recogniser streams. */
  async function join(person: Person, hint: string | null = null) {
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

  const invite = (event: CalendarEvent, ...people: Person[]) => {
    for (const person of people)
      calendar.events.set(person.connection, [seenBy(event, person.email)]);
  };
  const onIgnis = (state: { participants: { user_id: string; on_ignis: boolean }[] }) =>
    state.participants.filter((p) => p.on_ignis).map((p) => p.user_id);
  const lines = (client: Client) => client.events.filter((e) => e.type === "transcript.line");
  /** Past the hangover of anything said before. */
  const quiet = () => Bun.sleep(900);

  it("groups two invitees: each voice once, and no line in another's panel", async () => {
    invite(event([ana.email, ben.email]), ana, ben);
    const a = await join(ana);
    const b = await join(ben);
    expect(a.state.meeting_id).not.toBeNull();
    expect(b.state.meeting_id).toBe(a.state.meeting_id);
    expect(onIgnis(b.state).sort()).toEqual([ana.user_id, ben.user_id].sort());
    expect(onIgnis(a.state)).toEqual([ana.user_id]);
    expect(onIgnis((await a.client.next("session.state")).payload).length).toBe(2);
    expect(a.keyterms).toContain("Zephyr");
    expect(a.keyterms).toContain("ben");
    expect(saved.get(`${ana.company_id}:${a.session_id}`)?.pack.terms[0]?.surface).toBe("Zephyr");

    // Nobody on a grouped mic: the far end is transcribed.
    await b.say(FRAME_SOURCE.system);
    expect(b.streams.system.voiced).toBeGreaterThan(5);
    // Ana speaks: her voice is transcribed on her mic, and not again from Ben's call audio.
    const before = b.streams.system.voiced;
    await a.say(FRAME_SOURCE.mic);
    await b.say(FRAME_SOURCE.system);
    expect(a.streams.mic.voiced).toBeGreaterThan(5);
    expect(b.streams.system.voiced).toBe(before);
    expect(b.streams.mic.voiced).toBe(0);
    await quiet();
    await b.say(FRAME_SOURCE.system);
    expect(b.streams.system.voiced).toBeGreaterThan(before);

    await quiet();
    const secret = "the Zephyr numbers are confidential";
    a.streams.mic.inject(secret);
    await eventually(() => expect(JSON.stringify(lines(a.client))).toContain("confidential"));
    await Bun.sleep(100);
    expect(JSON.stringify(b.client.events)).not.toContain("confidential");

    await a.stop();
    await eventually(() => expect(saved.has(`${ana.company_id}:${a.session_id}`)).toBe(false));
    await b.stop();
    const meeting = a.state.meeting_id as string;
    await eventually(async () => {
      const rows = await sql(
        urlFor(database),
        `SELECT s.user_id, s.stop_reason, s.ended_at, m.ended_at AS meeting_ended
           FROM sessions s JOIN meetings m ON m.id = s.meeting_id WHERE m.id = '${meeting}'`,
      );
      expect(rows.length).toBe(2);
      for (const row of rows) {
        expect(row.stop_reason).toBe("user");
        expect(row.ended_at).not.toBeNull();
        expect(row.meeting_ended).not.toBeNull();
      }
      expect([...(await storage.forCompany(acme).termUses()).values()]).toEqual([1]);
    });
    // Ben stored nothing of what Ana said.
    const stored = jobs.filter((job) => job.scope.user_id === ben.user_id);
    expect(JSON.stringify(stored)).not.toContain("confidential");
  }, 20_000);

  it("groups nobody who is not invited, whatever calendar id the client names", async () => {
    const meeting = event([ana.email, ben.email], { uid: "uid-private", event_id: "evt-private" });
    invite(meeting, ana);
    // Eve's calendar does not list her on the event she names.
    calendar.events.set(eve.connection, [meeting]);
    const a = await join(ana);
    const e = await join(eve, "evt-private");
    expect(e.state.meeting_id).toBeNull();
    expect(onIgnis(e.state)).toEqual([eve.user_id]);
    await a.say(FRAME_SOURCE.mic);
    await e.say(FRAME_SOURCE.system);
    expect(e.streams.system.voiced).toBeGreaterThan(5);
    await a.stop();
    await e.stop();
    await quiet();
  }, 20_000);

  it("reveals no colleague through an own calendar that is somebody else's", async () => {
    const listed = event([eve.email, ana.email, ben.email, "eve@home.test"], { uid: "uid-home" });
    calendar.events.set(eve.connection, [seenBy(listed, "eve@home.test")]);
    const e = await join(eve, "evt-1");
    expect(e.state.meeting_id).toBeNull();
    expect(e.state.participants.map((p) => p.user_id)).toEqual([eve.user_id]);
    await e.stop();
    await quiet();
  }, 20_000);

  it("shares nothing, not even the row, with a copy its people do not list", async () => {
    const real = event([ana.email, ben.email], { uid: "uid-copied" });
    invite(real, ana);
    invite({ ...real, invitees: [...real.invitees, { email: eve.email, declined: false }] }, eve);
    const a = await join(ana);
    const e = await join(eve);
    expect(onIgnis(e.state)).toEqual([eve.user_id]);
    expect(e.state.meeting_id).not.toBe(a.state.meeting_id);
    await a.say(FRAME_SOURCE.mic);
    await e.say(FRAME_SOURCE.system);
    expect(e.streams.system.voiced).toBeGreaterThan(5);
    a.streams.mic.inject("only for the invited");
    await eventually(() => expect(lines(a.client).length).toBeGreaterThan(0));
    await Bun.sleep(100);
    expect(JSON.stringify(e.client.events)).not.toContain("only for the invited");
    await a.stop();
    await e.stop();
    await quiet();
  }, 20_000);

  it("never groups across companies, even with one iCalUID and both addresses listed", async () => {
    const shared = event([ana.email, gil.email], { uid: "uid-client-call" });
    invite(shared, ana, gil);
    const a = await join(ana);
    const g = await join(gil);
    expect(a.state.meeting_id).not.toBeNull();
    expect(g.state.meeting_id).not.toBe(a.state.meeting_id);
    expect(g.state.participants.map((p) => p.user_id)).toEqual([gil.user_id]);
    await a.say(FRAME_SOURCE.mic);
    await g.say(FRAME_SOURCE.system);
    expect(g.streams.system.voiced).toBeGreaterThan(5);
    await a.stop();
    await g.stop();
    await quiet();
  }, 20_000);

  const endedAt = async (meeting: string | null) =>
    (await sql(urlFor(database), `SELECT ended_at FROM meetings WHERE id = '${meeting}'`))[0]
      ?.ended_at;

  it("keeps a meeting open over a reconnect, and ends it with its last session", async () => {
    invite(event([ana.email], { uid: "uid-reconnect" }), ana);
    const a = await join(ana);
    const meeting = a.state.meeting_id;
    a.client.socket.close();
    await a.client.closed;
    const auth = signToken({ ...ana, role: "member" }, KEY, "sa-east-1", "dev");
    const url = `${gateway.base.replace("http", "ws")}/v1/stream?session=${a.session_id}`;
    const again = await Client.open(url, auth);
    expect((await again.start()).payload.meeting_id).toBe(meeting);
    await Bun.sleep(100);
    expect(await endedAt(meeting)).toBeNull();
    again.send(STOP);
    await eventually(async () => expect(await endedAt(meeting)).not.toBeNull());
    again.socket.close();
  });

  it("gives a grouped listener the judge's card for what a colleague did not catch", async () => {
    invite(event([ana.email, ben.email], { uid: "uid-case-9" }), ana, ben);
    const a = await join(ana);
    const b = await join(ben);
    b.streams.mic.inject("The budget for next quarter is still open.");
    await eventually(() => expect(lines(b.client).length).toBe(1));
    a.streams.mic.inject("Sorry, what do you mean?");
    const card = (await b.client.next("card.shown")).payload;
    expect(card.signal).toBe("not_understood");
    expect(card.targets).toEqual([ben.user_id]);
    expect(lines(b.client).length).toBe(1);
    expect(a.client.events.some((e) => e.type === "card.shown")).toBe(false);
    await a.stop();
    await b.stop();
    await quiet();
  });

  describe("the shared transcript (D-069 to D-072)", () => {
    /** Test data: nothing here approves an entry of the repository's catalogue. */
    let catalogue: PragmaticEntry[] = [];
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
    const consent = async (person: Person, granted: boolean) => {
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
      sql(
        urlFor(database),
        `SELECT user_id, text FROM shared_lines WHERE meeting_id = '${meeting}'`,
      );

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

    it("reads one's own consent, and agrees only to the wording in force (D-083)", async () => {
      const ask = async (person: Person, body?: object) => {
        const auth = signToken({ ...person, role: "member" }, KEY, "sa-east-1", "dev");
        const response = await fetch(`${gateway.base}/v1/me/consents/shared_transcript`, {
          method: body ? "PUT" : "GET",
          headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        // biome-ignore lint/suspicious/noExplicitAny: a JSON reply, checked field by field below
        const reply = (await response.json()) as any;
        if (response.ok) expect(validateSharedTranscriptConsent(reply)).toBe(true);
        return { status: response.status, body: reply };
      };
      const rows = () =>
        sql(
          urlFor(database),
          `SELECT text_version, withdrawn_at FROM transcript_consents
            WHERE user_id = '${ana.user_id}' ORDER BY consented_at`,
        );
      const current = TRANSCRIPT_CONSENT_VERSION;
      const never = {
        kind: "shared_transcript",
        granted: false,
        at: null,
        text_version: null,
        current_text_version: current,
      };
      const stale = { granted: true, text_version: "2020-01-01" };
      const refused = { status: 409, body: { code: "stale_consent_text" } };

      expect((await ask(ana)).body).toEqual(never);
      expect(await ask(ana, stale)).toMatchObject(refused);
      expect((await ask(ana, { granted: true })).status).toBe(422);
      expect(await rows()).toEqual([]);

      const agreed = (await ask(ana, { granted: true, text_version: current })).body;
      expect(agreed).toMatchObject({ granted: true, text_version: current });
      expect((await ask(ana)).body).toEqual(agreed);
      // Hers alone.
      expect((await ask(ben)).body).toEqual(never);
      expect(await ask(ana, stale)).toMatchObject(refused);
      expect(await rows()).toEqual([{ text_version: current, withdrawn_at: null }]);

      // A page still open on an earlier wording can always stop.
      const stopped = (await ask(ana, { ...stale, granted: false })).body;
      expect(stopped).toMatchObject({ granted: false, text_version: current });
      expect(Date.parse(stopped.at)).toBeGreaterThanOrEqual(Date.parse(agreed.at));
      expect((await ask(ana)).body).toEqual(stopped);

      // A consent to an earlier wording is read as such.
      await sql(
        urlFor(database),
        `INSERT INTO transcript_consents (company_id, id, user_id, text_version)
           VALUES ('${ana.company_id}', '${newUuid()}', '${ana.user_id}', '2020-01-01')`,
      );
      expect((await ask(ana)).body).toMatchObject({
        granted: true,
        text_version: "2020-01-01",
        current_text_version: current,
      });
      expect((await ask(ana, { granted: false, text_version: current })).body.granted).toBe(false);
    });

    it("keeps words of consenting microphones only, for the people who attended", async () => {
      jobs.length = 0;
      await consent(ana, true);
      await consent(eve, true);
      const meeting = await meet("uid-shared", async (a, b) => {
        // D-071: nothing of it reaches a live panel.
        expect(JSON.stringify(b.events)).not.toContain("invoices");
        expect(JSON.stringify(a.events)).not.toContain("budget worry");
        expect(lines(a).length).toBe(1);
      });
      const kept = await reads(ana, meeting);
      expect(kept.map((l) => [l.user_id, l.text])).toEqual([
        [ana.user_id, "We ship the invoices on Friday."],
        [null, ""],
        [null, ""],
      ]);
      expect(Math.round(Number(kept[0]?.days))).toBe(30);
      // Nobody else's words are stored anywhere in the transcript.
      expect(JSON.stringify(await all(meeting))).not.toMatch(/budget|client says/);
      // Ben shares nothing, Eve was not there, an admin is nobody special.
      expect(await reads(ben, meeting)).toEqual([]);
      expect(await reads(eve, meeting)).toEqual([]);
      expect(await reads(acme, meeting)).toEqual([]);
      // A session on the meeting's row after it is over is not attendance.
      await sql(
        urlFor(database),
        `INSERT INTO sessions (company_id, id, meeting_id, user_id, mode, started_at)
         VALUES ('${eve.company_id}', '${newUuid()}', '${meeting}', '${eve.user_id}', 'meeting',
                 now() + interval '5 minutes')`,
      );
      expect(await reads(eve, meeting)).toEqual([]);
      // Ben opts in after the meeting ended: he was there, and still reads nothing of it (D-084).
      await consent(ben, true);
      expect(await reads(ben, meeting)).toEqual([]);

      // Withdrawing removes the person's lines, and their reading (D-018).
      await consent(ana, false);
      expect(await reads(ana, meeting)).toEqual([]);
      expect((await all(meeting)).map((l) => l.user_id)).toEqual([null, null]);
      await consent(ben, false);
    }, 30_000);

    it("removes a deactivated person's lines, and keeps none with a retention of 0", async () => {
      jobs.length = 0;
      await consent(ana, true);
      await consent(ben, true);
      const meeting = await meet("uid-shared-gone");
      expect((await all(meeting)).filter((l) => l.user_id === ben.user_id).length).toBe(1);
      await storage.forCompany(acme).updateMember(ben.user_id, { status: "deactivated" });
      expect((await all(meeting)).filter((l) => l.user_id === ben.user_id).length).toBe(0);
      expect((await all(meeting)).filter((l) => l.user_id === ana.user_id).length).toBe(1);
      await storage.forCompany(acme).updateMember(ben.user_id, { status: "active" });

      const settings = await storage.forCompany(acme).settings();
      await storage.forCompany(acme).saveSettings({ ...settings, retention_days: 7 });
      const week = await meet("uid-shared-week");
      expect(Math.round(Number((await reads(ana, week))[0]?.days))).toBe(7);
      await storage.forCompany(acme).saveSettings({ ...settings, retention_days: 0 });
      const none = await meet("uid-shared-none");
      expect(await all(none)).toEqual([]);
      await storage.forCompany(acme).saveSettings(settings);

      await sql(
        urlFor(database),
        "UPDATE shared_lines SET at = at - interval '8 days', expires_at = expires_at - interval '8 days'",
      );
      await storage.purgeExpired();
      expect(await all(week)).toEqual([]);
      await consent(ana, false);
    }, 40_000);

    it("is read only by those sharing when it ended, sitting by sitting (D-084)", async () => {
      jobs.length = 0;
      const reader = await startGateway("dev", undefined, {
        people: storagePeople(storage, "sa-east-1"),
        slow: { storage, queue },
        model: { translate: async () => "x" } as Pick<ModelPort, "translate"> as ModelPort,
      });
      const status = async (who: Person, path: string) => {
        const auth = signToken({ ...who, role: "member" }, KEY, "sa-east-1", "dev");
        const response = await fetch(`${reader.base}/v1${path}`, {
          headers: { authorization: `Bearer ${auth}` },
        });
        return { status: response.status, text: await response.text() };
      };
      await consent(ana, true);
      await consent(ben, true);
      // Ben stops sharing before the end, and agrees again after it.
      const meeting = await meet("uid-shared-at-end", async () => {
        await consent(ben, false);
      });
      const path = `/meetings/${meeting}/transcript`;
      await consent(ben, true);
      expect(await reads(ben, meeting)).toEqual([]);
      expect((await status(ben, path)).status).toBe(404);
      expect((await status(ben, `${path}?translate=pt-BR`)).status).toBe(404);
      expect((await status(ben, "/me/meetings")).text).not.toContain(meeting);
      // Ana shared throughout. Ben is not named: he cannot read it.
      expect((await reads(ana, meeting)).length).toBeGreaterThan(0);
      const listed = JSON.parse((await status(ana, "/me/meetings")).text).items.find(
        (m: { meeting_id: string }) => m.meeting_id === meeting,
      );
      expect(listed.participants.map((p: { display_name: string }) => p.display_name)).toEqual([
        "ana",
      ]);
      // Withdrawing and agreeing again after the end keeps the reading: she shared at the end.
      await consent(ana, false);
      await consent(ana, true);
      const before = (await reads(ana, meeting)).length;
      expect(before).toBeGreaterThan(0);

      // The meeting is reopened and ends again: that opens nothing of the first sitting.
      await sql(
        urlFor(database),
        `UPDATE meetings SET ended_at = now() + interval '1 hour' WHERE id = '${meeting}'`,
      );
      expect(await reads(ben, meeting)).toEqual([]);
      expect((await reads(ana, meeting)).length).toBe(before);
      await reader.close();
      await consent(ana, false);
      await consent(ben, false);
    }, 30_000);

    it("marks an approved culture expression, and only while it stays approved", async () => {
      jobs.length = 0;
      const entry: PragmaticEntry = {
        id: "test-friday",
        language: "en",
        pattern: "on friday",
        expression: "on Friday",
        intended_meaning: { en: "Often means by the end of Friday." },
        misread_meaning: { en: "It can be read as Friday morning." },
        example: "On Friday.",
        status: "approved",
        reviewed_by: "test data",
        version: 1,
      };
      catalogue = [entry];
      await consent(ana, true);
      const meeting = await meet("uid-shared-culture");
      catalogue = [];
      const culture = async (pragmatics: PragmaticEntry[]) => {
        const reader = await startGateway("dev", undefined, {
          people: storagePeople(storage, "sa-east-1"),
          slow: { storage, queue },
          pragmatics,
        });
        const auth = signToken({ ...ana, role: "member" }, KEY, "sa-east-1", "dev");
        const response = await fetch(`${reader.base}/v1/meetings/${meeting}/transcript`, {
          headers: { authorization: `Bearer ${auth}` },
        });
        const body = (await response.json()) as SharedTranscript;
        expect(validateSharedTranscript(body)).toBe(true);
        await reader.close();
        return body.lines.flatMap((l) => l.spans).filter((s) => s.kind === "culture");
      };
      expect(await culture([entry])).toMatchObject([
        { meaning: "Often means by the end of Friday.", meaning_language: "en" },
      ]);
      // Taken back, or changed since: the span kept with the line is not answered.
      expect(await culture([])).toEqual([]);
      expect(await culture([{ ...entry, version: 2 }])).toEqual([]);
      await consent(ana, false);
    }, 30_000);

    it("is read only by sharing attendees, with spans and cached translations", async () => {
      jobs.length = 0;
      const asked: string[] = [];
      const reader = await startGateway("dev", undefined, {
        people: storagePeople(storage, "sa-east-1"),
        slow: { storage, queue },
        model: {
          translate: async ({ text, languages }) => {
            asked.push(text);
            return `[${languages[1]}] ${text}`;
          },
        } as Pick<ModelPort, "translate"> as ModelPort,
      });
      const get = async (who: Scope, path: string) => {
        const auth = signToken({ ...who, role: "member" }, KEY, "sa-east-1", "dev");
        const response = await fetch(`${reader.base}/v1${path}`, {
          headers: { authorization: `Bearer ${auth}` },
        });
        const cache = response.headers.get("cache-control");
        // biome-ignore lint/suspicious/noExplicitAny: validated against the contracts below
        return { status: response.status, cache, body: (await response.json()) as any };
      };
      /** Whose lines have a translation kept. */
      const cached = async (meeting: string) => {
        const rows = await sql(
          urlFor(database),
          `SELECT user_id FROM shared_lines
            WHERE meeting_id = '${meeting}' AND translations <> '{}'`,
        );
        return rows.map((row) => (row as { user_id: string }).user_id);
      };

      await consent(ana, true);
      await consent(ben, true);
      await consent(eve, true);
      await storage.forCompany(acme).addTerm({
        surface: "invoices",
        language: "en",
        kind: "jargon",
        meaning: "os boletos",
        meaning_language: "pt-BR",
        source: "admin",
      });
      const meeting = await meet("uid-shared-read");
      const path = `/meetings/${meeting}/transcript`;
      // A hint of Ana's, in words that appear in no line.
      const [first] = (await get(ana, path)).body.lines;
      await storage.forUser(ana).saveIntervention({
        intervention_id: newUuid(),
        session_id: newUuid(),
        segment_id: first.segment_id,
        kind: "word_hint",
        signal: "trails_off",
        target_user_id: ana.user_id,
        expression: "umbrella",
        meaning: "guarda-chuva",
        plain: null,
        tier: 2,
        latency_ms: 10,
        shown: true,
        dropped_reason: null,
        created_at: new Date().toISOString(),
        card: null,
      });

      const list = await get(ana, "/me/meetings");
      expect(validateMeetingsPage(list.body)).toBe(true);
      expect(list.cache).toBe("no-store");
      const summary = list.body.items.find((m: { meeting_id: string }) => m.meeting_id === meeting);
      expect(summary.title).toBeNull();
      expect(summary.participants.map((p: { display_name: string }) => p.display_name)).toEqual([
        "ana",
        "ben",
      ]);

      const read = await get(ben, path);
      expect([read.status, read.cache]).toEqual([200, "no-store"]);
      expect(validateSharedTranscript(read.body)).toBe(true);
      expect(read.body.lines.map((l: { speaker: { label: string } }) => l.speaker.label)).toEqual([
        "ana",
        "ben",
        "Someone who isn't sharing spoke",
      ]);
      expect(read.body.lines[2]).toMatchObject({ text: "", spans: [], translation: null });
      expect(read.body.lines[0].translation).toBeNull();
      expect(JSON.stringify(read.body)).not.toMatch(/umbrella|guarda-chuva|intervention|word_hint/);
      expect(asked).toEqual([]);

      // Not there, an admin, another company, no such meeting.
      for (const other of [eve, acme, gil]) {
        expect((await get(other, path)).status).toBe(404);
        expect(JSON.stringify((await get(other, "/me/meetings")).body)).not.toContain(meeting);
      }
      expect((await get(ana, `/meetings/${newUuid()}/transcript`)).status).toBe(404);
      expect((await get(ana, "/meetings/x/transcript")).status).toBe(404);
      expect((await get(ana, `${path}?translate=fr`)).status).toBe(400);

      // Translated once, then from the cache; markers are never sent to a model.
      const translated = await get(ana, `${path}?translate=pt-BR`);
      expect(validateSharedTranscript(translated.body)).toBe(true);
      expect(translated.body.lines[0].translation).toBe("[pt-BR] We ship the invoices on Friday.");
      expect(translated.body.lines[2].translation).toBeNull();
      expect(asked.length).toBe(2);
      await get(ben, `${path}?translate=pt-BR`);
      expect(asked.length).toBe(2);
      expect((await cached(meeting)).length).toBe(2);

      // Hover meanings are English, and the translation's language when it is on.
      expect(translated.body.lines[0].spans).toEqual([
        expect.objectContaining({ meaning: "os boletos", meaning_language: "pt-BR" }),
      ]);
      expect((await get(ana, path)).body.lines[0].spans).toEqual([
        expect.objectContaining({ meaning: "os boletos", meaning_language: "pt-BR" }),
      ]);
      const esTranslated = await get(ana, `${path}?translate=es-419`);
      expect(esTranslated.status).toBe(200);
      expect(esTranslated.body.lines[0].translation).toBe(
        "[es-419] We ship the invoices on Friday.",
      );
      await get(ben, `${path}?translate=es-419`);
      expect(asked.length).toBe(4);

      // Over the limit: nothing new is translated; what needs no model is still read.
      const limited = await startGateway("dev", undefined, {
        people: storagePeople(storage, "sa-east-1"),
        slow: { storage, queue },
        model: { translate: async () => "x" } as Pick<ModelPort, "translate"> as ModelPort,
        limiter: { take: async () => false, close: async () => {} },
      });
      const over = async (query: string) =>
        (
          await fetch(`${limited.base}/v1${path}${query}`, {
            headers: {
              authorization: `Bearer ${signToken({ ...ana, role: "member" }, KEY, "sa-east-1", "dev")}`,
            },
          })
        ).status;
      expect(await over("")).toBe(200);
      expect(await over("?translate=pt-BR")).toBe(200);
      await sql(
        urlFor(database),
        `UPDATE shared_lines SET translations = '{}' WHERE meeting_id = '${meeting}'`,
      );
      expect(await over("?translate=pt-BR")).toBe(429);
      await limited.close();
      await get(ana, `${path}?translate=pt-BR`);

      // A reader who does not share reads nothing.
      await consent(ben, false);
      expect((await get(ben, path)).status).toBe(404);
      expect((await get(ben, "/me/meetings")).body.items).toEqual([]);
      // Withdrawing took Ben's line and its translation with it.
      expect(await cached(meeting)).toEqual([ana.user_id]);
      const after = await get(ana, path);
      expect(JSON.stringify(after.body)).not.toContain("budget worry");
      expect(after.body.lines.length).toBe(2);

      // A deleted line goes with its translation; an expired one is not read.
      await sql(
        urlFor(database),
        `DELETE FROM shared_lines WHERE meeting_id = '${meeting}' AND user_id IS NULL`,
      );
      expect((await get(ana, path)).body.lines.length).toBe(1);
      await sql(
        urlFor(database),
        `UPDATE shared_lines SET at = at - interval '31 days',
           expires_at = expires_at - interval '31 days' WHERE meeting_id = '${meeting}'`,
      );
      expect((await get(ana, path)).status).toBe(404);
      await storage.purgeExpired();
      expect(await cached(meeting)).toEqual([]);
      await consent(ana, false);
      await consent(eve, false);
      await reader.close();
    }, 40_000);
  });

  it("goes on alone when the calendar cannot be read", async () => {
    invite(event([ana.email]), ana);
    calendar.down = true;
    const a = await join(ana);
    calendar.down = false;
    expect(a.state.meeting_id).toBeNull();
    await a.say(FRAME_SOURCE.mic);
    expect(a.streams.mic.voiced).toBeGreaterThan(5);
    await a.stop();
  });
});

describe.skipIf(!process.env.REDIS_URL)("the pack store", () => {
  it("keeps a pack under its company and session, for a limited time, until removed", async () => {
    const redisUrl = process.env.REDIS_URL as string;
    const store = valkeyPackStore(redisUrl, () => {});
    const valkey = new Redis(redisUrl);
    const [company, session] = [newUuid(), newUuid()];
    const pack = { keyterms: ["Ignis"], cards: [] } as unknown as SessionPack;
    await store.save(company, session, pack);
    const key = packKey(company, session);
    expect(JSON.parse((await valkey.get(key)) as string)).toEqual(pack);
    expect(await valkey.ttl(key)).toBeGreaterThan(0);
    await store.remove(company, session);
    expect(await valkey.exists(key)).toBe(0);
    await store.close();
    await valkey.quit();
  });
});

describe("the next meeting (D-136)", () => {
  const now = Date.parse("2026-12-02T12:00:00.000Z");
  const at = (minutes: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    event_id: `e${minutes}`,
    uid: `u${minutes}`,
    occurrence_start: new Date(now + minutes * 60_000).toISOString(),
    start: now + minutes * 60_000,
    end: now + (minutes + 30) * 60_000,
    title: "x",
    invitees: [{ email: "ana@acme.test", declined: false, self: true }],
    owner_declined: false,
    ...over,
  });
  const next = (events: CalendarEvent[], own = true) =>
    nextMeetingStart(
      events.map((event) => ({ event, own })),
      "Ana@acme.test",
      now,
    );

  it("is the earliest one the person attends, also one just begun", () => {
    expect(next([at(90), at(45)])).toBe(now + 45 * 60_000);
    expect(next([at(-3), at(45)])).toBe(now - 3 * 60_000);
  });

  it("skips what is over, long begun, declined or not theirs", () => {
    expect(next([at(-60), at(-20)])).toBeNull();
    expect(next([at(30, { owner_declined: true })])).toBeNull();
    expect(next([at(30, { invitees: [] })])).toBeNull();
  });
});
