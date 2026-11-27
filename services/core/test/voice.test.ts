// Voice consent, enrolment (D-055) and matching (D-014, D-056) through the gateway against a real
// Postgres, with fake voices. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type ClientMessage,
  encodeFrame,
  FRAME_SOURCE,
  type Room,
  validateSessionCreated,
  validateVoiceprint,
} from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import { FakeIntegrations } from "../src/integrations/fake.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany, registerRoomUnit } from "../src/storage/operator.ts";
import { createVoice, VOICE_CONSENT_VERSION } from "../src/voice/index.ts";
import type { Job } from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import {
  admitted,
  Client,
  eventually,
  type Gateway,
  KEY,
  refused,
  START,
  STOP,
  startGateway,
} from "./helpers.ts";
import { ToneEmbedder, tone } from "./voice-helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_voice_${suffix}`;
const login = `ignis_test_voice_app_${suffix}`;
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

async function query(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

const ENROL = {
  ...(START(["mic"]) as object),
  mode: "voice_enrol",
} as ClientMessage;
const person = (email: string) => ({
  email,
  display_name: email.split("@")[0] as string,
  native_language: "pt-BR" as const,
  learning_language: "en" as const,
});

describe.skipIf(!enabled)("voice consent and enrolment", () => {
  let storage: Storage;
  let gateway: Gateway;
  let off: Gateway;
  let admin: Scope;
  const people: Record<string, Scope> = {};
  const embedder = new ToneEmbedder();
  const jobs: Job[] = [];
  const calendar = new FakeIntegrations();
  const options = { embedder, key: Buffer.alloc(32, 7), threshold: 0.75 };
  const tokenFor = (scope: Scope) =>
    signToken({ ...scope, role: "member" }, KEY, "sa-east-1", "dev");
  const rows = async (table: string, user: Scope) =>
    (
      await query(
        urlFor(database),
        `SELECT * FROM ${table} WHERE user_id = '${user.user_id}' ORDER BY 1, 2`,
      )
    ).rows;

  async function call(method: string, path: string, who: string, body?: unknown, on = gateway) {
    const response = await fetch(`${on.base}/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${tokenFor(people[who] as Scope)}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  async function begin(who: string) {
    const made = await call("POST", "/me/voiceprint", who, {
      consent_text_version: VOICE_CONSENT_VERSION,
    });
    expect(made.status).toBe(200);
    expect(validateSessionCreated(made.body)).toBe(true);
    const client = await Client.open(made.body.stream_url, tokenFor(people[who] as Scope));
    client.send(ENROL);
    const state = await client.next("session.state");
    expect(state.payload).toMatchObject({ status: "active", mode: "voice_enrol" });
    const say = async (hz: number, frames: number) => {
      tone(hz, frames).forEach((packet, i) => {
        client.socket.send(encodeFrame(FRAME_SOURCE.mic, i + 1, packet));
      });
      await client.settled();
    };
    return { client, say, ...(made.body as { session_id: string; stream_url: string }) };
  }

  beforeAll(async () => {
    expect(Boolean(adminUrl), "DATABASE_URL must be set in CI").toBe(true);
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
    admin = await createCompany(urlFor(database), {
      name: "acme",
      plan: "team",
      region: "sa-east-1",
      domains: ["acme.test"],
      admin: person("boss@acme.test"),
    });
    people.boss = admin;
    for (const name of ["ana", "ben"]) {
      const added = await storage
        .forCompany(admin)
        .addMember({ ...person(`${name}@acme.test`), role: "member" });
      people[name] = { company_id: admin.company_id, user_id: added.user_id };
    }
    const guest = await storage.forCompany(admin).addGuest(person("gil@outside.test"));
    people.gil = { company_id: admin.company_id, user_id: guest.user_id };
    const gatewayOptions = {
      people: storagePeople(storage, "sa-east-1"),
      calendar,
      slow: {
        storage,
        queue: {
          publish: async (job: Job) => void jobs.push(job),
          subscribe: async () => {},
          close: async () => {},
        },
      },
      limiter: memoryRateLimiter(),
    };
    gateway = await startGateway("dev", undefined, { ...gatewayOptions, voice: options });
    off = await startGateway("dev", undefined, gatewayOptions);
  });

  afterAll(async () => {
    await gateway?.close();
    await off?.close();
    await storage?.close();
    if (!adminUrl) return;
    await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
  });

  it("has no voice route and no enrolment when switched off", async () => {
    for (const method of ["GET", "POST", "DELETE"]) {
      const body = method === "POST" ? { consent_text_version: VOICE_CONSENT_VERSION } : undefined;
      expect((await call(method, "/me/voiceprint", "ana", body, off)).status).toBe(404);
    }
    const auth = tokenFor(people.ana as Scope);
    const made = (await call("POST", "/sessions", "ana", undefined, off)).body;
    const client = await Client.open(made.stream_url, auth);
    client.send(ENROL);
    expect((await client.next("error")).payload.code).toBe("invalid_message");
    client.socket.close();
  });

  it("takes only the current consent text", async () => {
    const made = await call("POST", "/me/voiceprint", "ana", {
      consent_text_version: "2020-01-01",
    });
    expect(made).toMatchObject({ status: 422, body: { code: "consent_version" } });
    expect(await rows("consents", people.ana as Scope)).toHaveLength(0);
  });

  it("keeps an embedding, sealed, and nothing else", async () => {
    const before = await call("GET", "/me/voiceprint", "gil");
    expect(before.body).toEqual({ enrolled: false, consent_at: null, delete_after: null });
    const enrolment = await begin("gil");
    await enrolment.say(400, 500);
    enrolment.client.send(STOP);
    expect((await enrolment.client.next("session.state")).payload.status).toBe("stopped");
    const after = await call("GET", "/me/voiceprint", "gil");
    expect(validateVoiceprint(after.body)).toBe(true);
    expect(after.body.enrolled).toBe(true);
    const years =
      (Date.parse(after.body.delete_after) - Date.parse(after.body.consent_at)) / (365 * 864e5);
    expect(years).toBeCloseTo(3, 1);
    const [print] = await rows("voiceprints", people.gil as Scope);
    // 192 floats, the nonce and the tag; not the plain vector.
    expect(print.embedding.length).toBe(192 * 4 + 28);
    expect(await rows("consents", people.gil as Scope)).toMatchObject([
      { text_version: VOICE_CONSENT_VERSION, withdrawn_at: null },
    ]);
    // No recogniser line, nothing for the slow path.
    expect(enrolment.client.events.map((e) => e.type)).not.toContain("transcript.line");
    expect(jobs).toEqual([]);
    enrolment.client.socket.close();
  });

  it("makes nothing of too little speech", async () => {
    const enrolment = await begin("ana");
    await enrolment.say(400, 50);
    enrolment.client.send(STOP);
    expect((await enrolment.client.next("error")).payload.code).toBe("not_enough_speech");
    await enrolment.client.next("session.state");
    expect((await call("GET", "/me/voiceprint", "ana")).body.enrolled).toBe(false);
    enrolment.client.socket.close();
  });

  it("keeps an enrolment session to enrolment, and the person's own", async () => {
    const made = await call("POST", "/me/voiceprint", "gil", {
      consent_text_version: VOICE_CONSENT_VERSION,
    });
    const auth = tokenFor(people.gil as Scope);
    const client = await Client.open(made.body.stream_url, auth);
    client.send(START(["mic"]));
    expect((await client.next("error")).payload.code).toBe("invalid_message");
    expect(await refused(made.body.stream_url, tokenFor(people.ana as Scope))).toBe(403);
    expect((await call("POST", `/sessions/${made.body.session_id}/stop`, "gil")).status).toBe(204);
    client.socket.close();
    // A guest reaches nobody's other session.
    const other = (await call("POST", "/sessions", "ana")).body;
    expect(await refused(other.stream_url, auth)).toBe(401);
    expect((await call("POST", `/sessions/${other.session_id}/stop`, "gil")).status).toBe(401);
  });

  it("forgets on request, even in the middle of an enrolment", async () => {
    const enrolment = await begin("gil");
    await enrolment.say(400, 500);
    expect((await call("DELETE", "/me/voiceprint", "gil")).status).toBe(204);
    await enrolment.client.next("session.state");
    expect((await call("GET", "/me/voiceprint", "gil")).body.enrolled).toBe(false);
    expect(await rows("voiceprints", people.gil as Scope)).toHaveLength(0);
    expect((await rows("consents", people.gil as Scope)).every((c) => c.withdrawn_at)).toBe(true);
    enrolment.client.socket.close();
  });

  it("forgets whoever is deactivated, and what has expired", async () => {
    const voice = storage.forVoice(people.ben as Scope);
    const print = { embedding: Buffer.alloc(8), model: "tone", version: VOICE_CONSENT_VERSION };
    // Without a consent there is nothing to keep it under.
    expect(await voice.enrol(print)).toBe(false);
    await voice.consent(VOICE_CONSENT_VERSION);
    expect(await voice.enrol(print)).toBe(true);
    const line = {
      user_id: (people.ben as Scope).user_id,
      segment_id: newUuid(),
      session_id: newUuid(),
      ended_at: Date.now(),
    };
    expect(await voice.mark(line)).toBe(true);
    await storage.forUser(people.ben as Scope).saveSentence(line.session_id, {
      segment_id: line.segment_id,
      source: "room",
      user_id: line.user_id,
      text: "hello",
      language: "en",
      started_at: line.ended_at - 1000,
      ended_at: line.ended_at,
      asr_confidence: 1,
      recognised: true,
    });
    expect(await rows("utterances", people.ben as Scope)).toHaveLength(1);
    await storage.forCompany(admin).updateMember((people.ben as Scope).user_id, {
      status: "deactivated",
    });
    expect(await rows("voiceprints", people.ben as Scope)).toHaveLength(0);
    expect((await rows("consents", people.ben as Scope))[0].withdrawn_at).not.toBeNull();
    expect(await rows("utterances", people.ben as Scope)).toHaveLength(0);
    expect((await rows("recognised_lines", people.ben as Scope))[0].forgotten_at).not.toBeNull();

    const mine = storage.forVoice(people.ana as Scope);
    await mine.consent(VOICE_CONSENT_VERSION);
    await mine.enrol(print);
    await query(urlFor(database), "UPDATE voiceprints SET delete_after = now()");
    expect(await mine.status()).toBeNull();
    await storage.purgeExpired();
    expect(await rows("voiceprints", people.ana as Scope)).toHaveLength(0);
  });

  it("matches nobody whose consent is to an earlier text", async () => {
    await enrolled("gil", 1000);
    const scope = people.gil as Scope;
    const found = (version: string) =>
      storage.forVoice(scope).candidates([scope.user_id], [], version);
    expect(await found(VOICE_CONSENT_VERSION)).toHaveLength(1);
    expect(await found("a later text")).toEqual([]);
    await storage.forVoice(scope).forget();
  });

  /** 2 s of a tone as the recogniser gets it. */
  const pcm = (hz: number) => {
    const samples = Int16Array.from({ length: 32_000 }, (_, i) =>
      Math.round(9000 * Math.sin((2 * Math.PI * hz * i) / 16000)),
    );
    return new Uint8Array(samples.buffer);
  };

  async function enrolled(who: string, hz: number) {
    const scope = people[who] as Scope;
    await storage.forVoice(scope).consent(VOICE_CONSENT_VERSION);
    expect(await createVoice(storage, options).enrol(scope, pcm(hz))).toBe(true);
  }

  const kept = () =>
    jobs.flatMap((job) =>
      job.type === "sentence" && job.sentence.recognised
        ? [{ ...job, who: job.scope.user_id }]
        : [],
    );

  /** Ana's calendar: a meeting with these people invited. */
  async function invite(...names: string[]) {
    const ana = people.ana as Scope;
    const id = await storage.forCompany(ana).startIntegration("me", "google");
    await storage.signIn.integrationEvent(id, ana.company_id, ana.user_id, "conn-ana", "connected");
    const start = Date.now() - 60_000;
    const addresses = ["ana", ...names].map((name) =>
      name === "gil" ? "gil@outside.test" : `${name}@acme.test`,
    );
    calendar.events.set("conn-ana", [
      {
        event_id: "evt-1",
        uid: `${newUuid()}@calendar.test`,
        occurrence_start: new Date(start).toISOString(),
        start,
        end: start + 3_600_000,
        title: "Sync",
        places: ["sala  (8)"],
        invitees: addresses.map((email, i) => ({ email, declined: false, self: i === 0 })),
        owner_declined: false,
      },
    ]);
  }

  /** One sentence in this voice: 2 s of its tone, then the quiet that ends it. */
  async function speak(client: Client, source: 2 | 3, hz: number, from: number) {
    tone(hz, 100).forEach((packet, i) => {
      client.socket.send(encodeFrame(source, from + i, packet));
    });
    await client.settled();
    await Bun.sleep(500);
  }

  it("keeps a recognised voice of the call for that person only", async () => {
    await enrolled("gil", 1000);
    await enrolled("boss", 1600); // not invited
    await invite("gil", "ben");
    jobs.length = 0;
    const auth = tokenFor(people.ana as Scope);
    const made = (await call("POST", "/sessions", "ana")).body;
    const client = await Client.open(made.stream_url, auth);
    client.send(START(["mic", "system"]));
    await client.next("session.state");

    // An enrolled person who was not invited, and a voice nobody enrolled.
    await speak(client, FRAME_SOURCE.system, 1600, 1);
    await speak(client, FRAME_SOURCE.system, 2400, 101);
    expect(kept()).toEqual([]);

    await speak(client, FRAME_SOURCE.system, 1000, 201);
    await eventually(() => expect(kept()).toHaveLength(1));
    const [job] = kept();
    expect(job?.who).toBe((people.gil as Scope).user_id);
    expect(job).toMatchObject({ session_id: made.session_id, sentence: { source: "system" } });
    // Never a card or a word of it, and nothing in the owner's name.
    // Beside them, only the markers of the shared transcript, which have no words (D-069).
    expect(jobs.filter((j) => j.type !== "sentence" && j.type !== "other_spoke")).toEqual([]);
    expect(client.events.map((e) => e.type)).not.toContain("card.shown");

    const gil = storage.forUser(people.gil as Scope);
    if (job?.type !== "sentence") throw new Error("no sentence");
    expect(await gil.saveSentence(job.session_id, job.sentence)).toBe("stored");
    expect(await gil.sentences(job.session_id)).toHaveLength(1);
    expect(await rows("utterances", people.gil as Scope)).toMatchObject([{ recognised: true }]);
    expect(await storage.forUser(people.ana as Scope).sentences(job.session_id)).toEqual([]);

    // Withdrawn: a sentence still queued is not written, and the voice is not matched again.
    expect((await call("DELETE", "/me/voiceprint", "gil")).status).toBe(204);
    const late = { ...job.sentence, segment_id: newUuid() };
    expect(await gil.saveSentence(job.session_id, late)).toBe("not_stored");
    const analysed = embedder.heard;
    await speak(client, FRAME_SOURCE.system, 1000, 301);
    expect(kept()).toHaveLength(1);
    // Nobody invited consents: the voice is not even analysed.
    expect(embedder.heard).toBe(analysed);
    client.send(STOP);
    client.socket.close();
  });

  it("recognises voices of a room among the joined and the invited", async () => {
    await enrolled("gil", 1000);
    await enrolled("ana", 400);
    await invite("gil");
    jobs.length = 0;
    const room = (await call("POST", "/rooms", "boss", { name: "Sala" })).body as Room;
    const unit = await registerRoomUnit(urlFor(database), `IGN-${newUuid()}`);
    await call("POST", "/devices/room/pair", "boss", {
      room_id: room.room_id,
      pairing_code: unit.pairing_code,
    });
    const post = async (path: string, auth: string, body: unknown) =>
      (
        await fetch(`${gateway.base}/v1${path}`, {
          method: "POST",
          headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      ).json() as Promise<Record<string, string>>;
    const issued = await post("/devices/room/token", "", {
      serial: unit.serial,
      secret: unit.secret,
    });
    const token = issued.device_token as string;
    const made = await post("/sessions", token, { mode: "meeting" });
    const device = await Client.open(made.stream_url as string, token);
    device.send({ ...(START([]) as object), sources: ["room"] } as ClientMessage);
    await device.next("session.state");

    // Nobody has joined: nobody's calendar says who was invited.
    await speak(device, FRAME_SOURCE.room, 1000, 1);
    expect(kept()).toEqual([]);

    const auth = tokenFor(people.ana as Scope);
    const asking = call("POST", `/rooms/${room.join_code}/join`, "ana", {});
    const joined = (await admitted(device, asking)).body;
    const phone = await Client.open(joined.stream_url, auth);
    phone.send(START([]));
    await phone.next("session.state");
    const lines = () => phone.events.filter((e) => e.type === "transcript.line").length;

    await speak(device, FRAME_SOURCE.room, 2400, 101); // nobody's
    await speak(device, FRAME_SOURCE.room, 1000, 201); // the invited guest
    await eventually(() => expect(kept()).toHaveLength(1));
    expect(kept()[0]?.who).toBe((people.gil as Scope).user_id);
    expect(kept()[0]).toMatchObject({ sentence: { source: "room" } });
    expect(lines()).toBe(0);

    await speak(device, FRAME_SOURCE.room, 400, 301); // Ana, who joined: as from her seat
    await eventually(() => expect(lines()).toBe(1));
    // Nothing goes back to the room's own socket.
    expect(device.events.map((e) => e.type)).not.toContain("transcript.line");
    // Kept from her phone, and marked as recognised, so that she can take it back (D-065).
    await eventually(() => expect(kept()).toHaveLength(2));
    expect(kept()[1]).toMatchObject({
      who: (people.ana as Scope).user_id,
      session_id: joined.session_id,
      sentence: { source: "room", recognised: true },
    });
    expect(await rows("recognised_lines", people.ana as Scope)).toMatchObject([
      { session_id: joined.session_id, forgotten_at: null },
    ]);
    device.send(STOP);
    phone.socket.close();
    device.socket.close();
  }, 20_000);

  it("takes back what came of recognising a voice, and nothing else (D-065)", async () => {
    const scope = people.boss as Scope;
    const mine = storage.forUser(scope);
    await enrolled("boss", 1600);
    const [session, other] = [newUuid(), newUuid()];
    const now = Date.now();
    const sentence = (recognised: boolean, ended_at: number) => ({
      segment_id: newUuid(),
      source: recognised ? ("room" as const) : ("mic" as const),
      user_id: scope.user_id,
      text: "umbrella",
      language: "en" as const,
      started_at: ended_at - 1000,
      ended_at,
      asr_confidence: 1,
      ...(recognised ? { recognised: true } : {}),
    });
    const own = sentence(false, now - 60_000);
    const heard = sentence(true, now);
    const used = sentence(true, now + 5000);
    for (const line of [heard, used])
      expect(
        await storage.forVoice(scope).mark({
          user_id: scope.user_id,
          segment_id: line.segment_id,
          session_id: session,
          ended_at: line.ended_at,
        }),
      ).toBe(true);
    await mine.saveSentence(other, own);
    for (const line of [heard, used]) await mine.saveSentence(session, line);

    const hint = (segment_id: string, expression: string, at: number) => ({
      kind: "hint_shown" as const,
      user_id: scope.user_id,
      segment_id,
      language: "en" as const,
      expression,
      meaning: "x",
      signal: "code_switch" as const,
      at: new Date(at).toISOString(),
    });
    // One card of the user's own, moved on by a recognised line; one that came of such a line.
    await mine.applyLearning(other, [hint(own.segment_id, "receipt", own.ended_at)]);
    await mine.applyLearning(session, [
      { ...hint(used.segment_id, "receipt", used.ended_at), kind: "used_on_your_own" },
      hint(heard.segment_id, "umbrella", heard.ended_at),
    ]);
    const report = {
      my_sentences: [],
      mistakes: [],
      words_needed: [],
      went_well: ["ok"],
      focus_next: "x",
    };
    await mine.saveReport(session, report);
    await mine.saveReport(other, report);
    const scene = {
      language: "en" as const,
      person_name: "P",
      person_role: "r",
      topic_id: "t",
    };
    await mine.saveScene({ ...scene, session_id: session, targets: ["umbrella"] });
    await mine.saveScene({ ...scene, session_id: other, targets: ["receipt"] });
    expect((await mine.cards()).map((c) => c.learning_state).sort()).toEqual([
      "DISCOVERED",
      "USED_INDEPENDENTLY",
    ]);

    expect((await call("DELETE", "/me/voiceprint", "boss")).status).toBe(204);

    expect((await rows("utterances", scope)).map((r) => r.id)).toEqual([own.segment_id]);
    expect(await mine.cards()).toMatchObject([
      { expression: "receipt", learning_state: "DISCOVERED", moments: 1 },
    ]);
    expect((await mine.moments()).map((m) => m.segment_id)).toEqual([own.segment_id]);
    expect((await mine.reports()).map((r) => r.session_id)).toEqual([other]);
    expect((await mine.recentScenes()).map((s) => s.session_id)).toEqual([other]);

    // Still queued when it was withdrawn: nothing comes back.
    expect(await mine.forgotten([own.segment_id, heard.segment_id])).toEqual(
      new Set([heard.segment_id]),
    );
    const jobsLeft = slowPath({ storage, model: { report: async () => report }, log: () => {} });
    await jobsLeft(
      {
        scope,
        session_id: session,
        type: "stopped",
        mode: "meeting",
        native_language: "pt-BR",
        learning_language: "en",
        proposals: [hint(heard.segment_id, "umbrella", heard.ended_at)],
        heard: [],
        quotes: true,
        sentences: [{ segment_id: heard.segment_id, text: "x", language: "en", words: [] }],
        words_needed: [],
      },
      async () => {},
    );
    await mine.saveSentence(session, { ...heard, recognised: false, source: "mic" });
    expect(await mine.cards()).toHaveLength(1);
    expect(await mine.reports()).toHaveLength(1);
    expect(await rows("utterances", scope)).toHaveLength(1);
    // And without a consent nothing more is marked.
    expect(
      await storage.forVoice(scope).mark({
        user_id: scope.user_id,
        segment_id: newUuid(),
        session_id: session,
        ended_at: now,
      }),
    ).toBe(false);
  });

  it("gives the application no way to read the table", async () => {
    const direct = new pg.Client({ connectionString: urlFor(database, login) });
    await direct.connect();
    await expect(direct.query("SELECT * FROM voiceprints")).rejects.toThrow("permission denied");
    await direct.end();
  });
});
