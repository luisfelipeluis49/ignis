// The slow path from a sentence to /me, against real Postgres and Valkey (infra/compose.yaml),
// with a scripted report model. The test makes its own database and its own queue names. Skipped
// without DATABASE_URL and REDIS_URL, except in CI.
//
// Who may read: nobody but the person. Another user, an admin and the same user id in another
// company get nothing.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type LearningState,
  type Report,
  type ReportsPage,
  validateDigest,
  validateReport,
  validateReportsPage,
  validateWordsPage,
  type WordsPage,
} from "@ignis/contracts";
import { Redis } from "iovalkey";
import pg from "pg";
import { FakeAsr } from "../src/asr/fake.ts";
import { signToken } from "../src/auth.ts";
import { devId } from "../src/dev/ids.ts";
import { createLog } from "../src/log.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { createPracticeLog } from "../src/practice/log.ts";
import { valkeyPracticeSessions } from "../src/practice/registry.ts";
import { startScene } from "../src/practice/scene.ts";
import { createPracticeServer } from "../src/practice/server.ts";
import { newUuid, openStorage, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { seedDev } from "../src/storage/operator.ts";
import { FakeTts } from "../src/tts/fake.ts";
import {
  type Consumer,
  createPublisher,
  type Job,
  type Publisher,
  queueNames,
  startConsumer,
} from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import {
  ANA,
  Client,
  eventually,
  type Gateway,
  KEY,
  people,
  START,
  startGateway,
  token,
} from "./helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
const enabled = Boolean(adminUrl && redisUrl) || process.env.CI === "true";

const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_slow_${suffix}`;
const login = `ignis_slow_app_${suffix}`;
const PASSWORD = "ignis_test_only";
const names = queueNames(`test-${suffix}`);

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

const ADIAR = "I need to adiar my meeting tomorrow.";
const USED = "Then let us postpone it to Friday.";
const FILLER = "That is all from my side.";
const CHUVA = "I forgot my guarda-chuva at the office.";
const WRONG = "I finish the slides yesterday.";
/** Said by someone else, on system audio: it must go nowhere. */
const COLLEAGUE = "Quokka zephyr, send me the numbers.";

const reportModel = () =>
  new ScriptedModel([
    {
      text: WRONG,
      report: {
        answer: {
          better: "I finished the slides yesterday.",
          mistakes: [{ kind: "grammar", topic: "verb_tense", why: "Passado: finished." }],
          went_well: ["Você explicou com clareza."],
          focus_next: "Passado dos verbos.",
        },
      },
    },
  ]);

describe.skipIf(!enabled)("slow path and /me", () => {
  let storage: Storage;
  let queue: Publisher;
  let consumer: Consumer;
  let gateway: Gateway;
  let redis: Redis;
  const model = reportModel();
  const jobs: Job[] = [];
  const workerLogs: string[] = [];

  beforeAll(async () => {
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await seedDev(urlFor(database));
    for (const name of ["usr_boss", "usr_carla", "usr_rec", "usr_win"])
      await query(
        urlFor(database),
        `INSERT INTO users (company_id, id, email, display_name, native_language,
           learning_language, role) VALUES ('${devId("cmp_dev")}', '${devId(name)}',
           '${name}@test.invalid', 'p', 'pt-BR', 'en', 'member')`,
      );
    await query(
      urlFor(database),
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30 });
    const publisher = createPublisher(
      redisUrl as string,
      createLog(() => {}),
      names,
    );
    queue = {
      ...publisher,
      publish(job) {
        jobs.push(job);
        return publisher.publish(job);
      },
    };
    const log = createLog((line) => workerLogs.push(line));
    consumer = startConsumer({
      redisUrl: redisUrl as string,
      log,
      names,
      retryAfterMs: 100,
      handle: slowPath({ storage, model, log }),
    });
    redis = new Redis(redisUrl as string);
    gateway = await startGateway("dev", undefined, { slow: { queue, storage }, pageSize: 1 });
  });

  afterAll(async () => {
    await gateway?.close();
    await consumer?.close();
    await queue?.close();
    await storage?.close();
    await redis?.del(names.stream, names.dead);
    redis?.disconnect();
    await query(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
  });

  /** A started meeting of one user, with a way to say things in it. */
  async function meeting(auth: string, user = ANA) {
    const session = await gateway.createSession(auth);
    const client = await Client.open(session.stream_url, auth);
    await client.start();
    const say = async (text: string, source: "mic" | "system" = "mic") => {
      const body = JSON.stringify({ text, source, speaker_user_id: user });
      await gateway.post(`/v1/dev/sessions/${session.session_id}/say`, auth, body);
      await client.next("transcript.line");
    };
    const stop = () => client.send({ type: "session.stop", reason: "user" });
    return { ...session, client, say, stop };
  }

  async function get<T>(path: string, auth: string): Promise<{ status: number; body: T }> {
    const response = await fetch(`${gateway.base}${path}`, {
      headers: { authorization: `Bearer ${auth}` },
    });
    return { status: response.status, body: (await response.json()) as T };
  }

  /** Every page, checked against the contract. */
  async function words(auth: string, state?: LearningState) {
    const items: WordsPage["items"] = [];
    let cursor: string | null = null;
    do {
      const search = new URLSearchParams(state ? { state } : {});
      if (cursor) search.set("cursor", cursor);
      const { body } = await get<WordsPage>(`/v1/me/words?${search}`, auth);
      expect(validateWordsPage(body)).toBe(true);
      items.push(...body.items);
      cursor = body.next_cursor;
    } while (cursor);
    return items;
  }

  const states = async (auth: string) =>
    Object.fromEntries((await words(auth)).map((w) => [w.expression, w.learning_state]));

  const reports = async (auth: string) => {
    const { body } = await get<ReportsPage>("/v1/me/reports", auth);
    expect(validateReportsPage(body)).toBe(true);
    return body.items;
  };

  const drained = () =>
    eventually(async () => expect(await redis.xlen(names.stream)).toBe(0), 5000);

  const ana = token("usr_ana");
  const ben = token("usr_ben");
  const admin = signToken(
    { company_id: devId("cmp_dev"), user_id: devId("usr_boss"), role: "admin" },
    KEY,
    "sa-east-1",
    "dev",
  );
  const elsewhere = token("usr_ana", "cmp_other");

  it("gives two cards their states and writes a report, to that person only", async () => {
    const other = await meeting(ben, devId("usr_ben"));
    const mine = await meeting(ana);
    await mine.say(ADIAR);
    // Heard live, while the meeting goes on.
    const live = await mine.client.next("learning_event.updated");
    expect(live.payload).toMatchObject({ expression: "postpone", learning_state: "DISCOVERED" });
    await mine.say(USED);
    await mine.say(COLLEAGUE, "system");
    await mine.say(FILLER);
    await mine.say(CHUVA);
    await mine.say(WRONG);
    mine.stop();

    const ready = await mine.client.next("report.ready");
    expect(ready.payload.session_id).toBe(mine.session_id);
    await drained();

    expect(await states(ana)).toEqual({ postpone: "ASSISTED", umbrella: "DISCOVERED" });
    expect((await words(ana, "ASSISTED")).map((w) => w.expression)).toEqual(["postpone"]);

    const list = await reports(ana);
    expect(list.map((r) => r.report_id)).toEqual([ready.payload.report_id]);
    const report = await get<Report>(`/v1/me/reports/${ready.payload.report_id}`, ana);
    expect(validateReport(report.body)).toBe(true);
    expect(report.body.body.mistakes).toHaveLength(1);
    expect(report.body.body.words_needed.map((w) => w.expression).sort()).toEqual([
      "postpone",
      "umbrella",
    ]);

    const digest = await get("/v1/me/digest", ana);
    expect(validateDigest(digest.body)).toBe(true);
    expect(digest.body).toMatchObject({ meetings: 1 });

    for (const auth of [ben, admin, elsewhere]) {
      expect(await words(auth)).toEqual([]);
      expect(await reports(auth)).toEqual([]);
      expect((await get(`/v1/me/reports/${ready.payload.report_id}`, auth)).status).toBe(404);
      expect((await get("/v1/me/digest", auth)).body).toMatchObject({
        meetings: 0,
        words_needed: [],
        moved: [],
      });
    }
    await other.client.settled();
    expect(other.client.events.map((e) => e.type)).toEqual(["session.state"]);
    other.stop();

    // The other person's words never left the gateway; nothing said is in a log.
    expect(JSON.stringify(jobs)).not.toContain("Quokka");
    const stored = await query(urlFor(database), "SELECT text, user_id FROM utterances");
    expect(stored.rows.map((r) => r.text).sort()).toEqual(
      [ADIAR, USED, FILLER, CHUVA, WRONG].sort(),
    );
    const logs = [...gateway.logs, ...workerLogs].join("");
    for (const said of ["Quokka", "adiar", "postpone", "slides", "guarda"])
      expect(logs).not.toContain(said);
  });

  it("does not repeat itself when a job comes again", async () => {
    const stopped = jobs.find((job) => job.type === "stopped") as Job;
    const calls = model.calls.length;
    const before = await words(ana);
    await queue.publish(stopped);
    await drained();
    expect(model.calls.length).toBe(calls);
    expect(await words(ana)).toEqual(before);
    expect(await reports(ana)).toHaveLength(1);
  });

  it("counts a word used on one's own at stop, but not one repeated after a colleague", async () => {
    const next = await meeting(ana);
    await next.say("Can you take the umbrella?", "system");
    await next.say("Yes, the umbrella.");
    await next.say("We can postpone the review.");
    next.stop();
    await eventually(
      async () =>
        expect(await states(ana)).toEqual({
          postpone: "USED_INDEPENDENTLY",
          umbrella: "DISCOVERED",
        }),
      5000,
    );
    await drained();
  });

  it("keeps nothing a Windows client said, and still helps (D-085)", async () => {
    const user = devId("usr_win");
    const auth = token("usr_win");
    for (const [os, kept] of [
      ["windows", false],
      ["unknown", false],
      ["macos", true],
    ] as const) {
      const session = await gateway.createSession(auth);
      const client = await Client.open(session.stream_url, auth);
      client.send({ ...START(), client: { kind: "desktop", version: "1.0.0", os } } as never);
      await client.next("session.state");
      jobs.length = 0;
      const say = async (text: string, source: "mic" | "system" = "mic") => {
        const body = JSON.stringify({ text, source, speaker_user_id: user });
        await gateway.post(`/v1/dev/sessions/${session.session_id}/say`, auth, body);
        await client.next("transcript.line");
      };
      await say(CHUVA);
      // Live help is the same.
      await client.next("card.shown");
      await say(WRONG);
      await say(FILLER);
      await say(USED);
      await say("The client says no.", "system");
      client.send({ type: "session.stop", reason: "user" });
      await eventually(() => expect(jobs.some((j) => j.type === "stopped")).toBe(true), 5000);
      await drained();
      const types = new Set(jobs.map((j) => j.type));
      expect([types.has("sentence"), types.has("other_spoke") && !kept]).toEqual([kept, false]);
      const rows = async (sql: string) => (await query(urlFor(database), sql)).rows;
      const of = `WHERE session_id = '${session.session_id}'`;
      const stored = await rows(`SELECT text FROM utterances ${of}`);
      expect(stored.length > 0).toBe(kept);
      const heard = await rows(`SELECT heard FROM word_moments ${of}`);
      if (heard.length) expect(heard.some((m) => m.heard !== null)).toBe(kept);
      const [report] = await rows(`SELECT body FROM conversation_reports ${of}`);
      expect(report.body.my_sentences.length > 0).toBe(kept);
      if (!kept) {
        expect(JSON.stringify(report.body)).not.toContain("slides");
        for (const mistake of report.body.mistakes)
          expect(mistake).toMatchObject({ said: "", better: "", why: "" });
      }
      client.socket.close();
    }
  }, 30_000);

  it("writes a report when no sentence is stored", async () => {
    const none = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 0 });
    const scope = { company_id: devId("cmp_dev"), user_id: devId("usr_carla") };
    const session_id = newUuid();
    const handle = slowPath({ storage: none, model: reportModel(), log: createLog(() => {}) });
    const sentences = [WRONG, FILLER, USED].map((text) => ({
      segment_id: newUuid(),
      text,
      language: "en" as const,
      words: text.split(" ").map((word) => ({ text: word, confidence: 0.99 })),
    }));
    const sent: string[] = [];
    await handle(
      {
        type: "stopped",
        scope,
        session_id,
        mode: "meeting",
        learning_language: "en",
        native_language: "pt-BR",
        proposals: [
          {
            kind: "hint_shown",
            user_id: scope.user_id,
            segment_id: sentences[2]?.segment_id as string,
            language: "en",
            expression: "postpone",
            meaning: "adiar",
            signal: "code_switch",
            at: new Date().toISOString(),
          },
        ],
        heard: [[sentences[2]?.segment_id as string, "adiar"]],
        quotes: true,
        sentences,
        words_needed: [],
      },
      async (n) => void sent.push(n.type),
    );
    expect(sent).toContain("report.ready");
    const reports = await none.forUser(scope).reports();
    expect(reports.map((r) => r.session_id)).toEqual([session_id]);
    // D-088: no quote of anything said, and no "heard" with the word moment.
    const kept = await none.forUser(scope).report(reports[0]?.report_id as string);
    expect(kept?.body).toMatchObject({
      my_sentences: [],
      mistakes: [{ kind: "grammar", topic: "verb_tense", said: "", better: "", why: "" }],
      went_well: [],
      focus_next: "",
    });
    expect(JSON.stringify(kept?.body)).not.toMatch(/slides|Passado/);
    expect(await none.forUser(scope).moments({ session_id })).toMatchObject([{ heard: null }]);
    expect(await none.forUser(scope).sentences(session_id)).toEqual([]);
    await none.close();
  });

  it("leaves a dead letter of ids and a code for a job that keeps failing", async () => {
    const session_id = newUuid();
    const segment_id = newUuid();
    await queue.publish({
      type: "sentence",
      // Storing another person's sentence is refused every time.
      scope: { company_id: devId("cmp_dev"), user_id: ANA },
      session_id,
      sentence: {
        segment_id,
        source: "mic",
        user_id: devId("usr_ben"),
        text: COLLEAGUE,
        language: "en",
        started_at: Date.now(),
        ended_at: Date.now(),
        asr_confidence: 1,
      },
    });
    await eventually(async () => expect(await redis.xlen(names.dead)).toBe(1), 8000);
    await drained();
    const [entry] = await redis.xrange(names.dead, "-", "+");
    expect(JSON.parse(entry?.[1][1] ?? "")).toEqual({
      type: "sentence",
      session_id,
      segment_id,
      code: "not_own",
    });
  }, 10_000);

  it("refuses a request that is not valid", async () => {
    expect((await get("/v1/me/words?state=MASTERED", ana)).status).toBe(400);
    expect((await get("/v1/me/words?cursor=nonsense", ana)).status).toBe(400);
    expect((await get("/v1/me/digest?week=2027-W53", ana)).status).toBe(400);
    expect((await get("/v1/me/digest?week=2026-W53", ana)).status).toBe(200);
    expect((await get("/v1/me/reports/rep_1", ana)).status).toBe(404);
    expect((await get("/v1/me/words", "not-a-token")).status).toBe(401);
  });

  it("moves a word recalled in practice, and keeps the person's sentences only", async () => {
    const quiet = createLog(() => {});
    const user = devId("usr_rec");
    const auth = token("usr_rec");
    const earlier = await meeting(auth, user);
    await earlier.say(CHUVA);
    await eventually(async () => expect(await states(auth)).toEqual({ umbrella: "DISCOVERED" }));

    const sessions = valkeyPracticeSessions(redisUrl as string, quiet);
    const publisher = createPublisher(redisUrl as string, quiet, names);
    const server = createPracticeServer({
      region: "sa-east-1",
      people,
      env: "dev",
      signingKey: KEY,
      sessions,
      queue: publisher,
      asr: new FakeAsr(),
      model: new ScriptedModel([]),
      tts: new FakeTts(quiet),
      voices: { en: "fake", "pt-BR": "fake" },
      voiceModels: null,
      scene: (identity, session_id) =>
        startScene(storage.forUser(identity), {
          session_id,
          learning_language: "en",
          native_language: "pt-BR",
        }),
      log: quiet,
      practiceLog: createPracticeLog(() => {}),
      frameMs: 0,
    });
    const url = `ws://127.0.0.1:${server.listen("127.0.0.1", 0)}`;
    const api = await startGateway("dev", undefined, { practice: { sessions, url } });
    const create = async () =>
      (await (await api.post("/v1/me/practice", auth, "{}")).json()) as {
        session_id: string;
        stream_url: string;
      };
    const replaced = await create();
    const { session_id, stream_url } = await create();
    // One live practice per person.
    expect(await sessions.find(replaced.session_id)).toBeNull();

    const client = await Client.open(stream_url, auth);
    client.send({
      type: "session.start",
      mode: "practice",
      profile: "team",
      meeting_hint: { calendar_event_id: null, join_code: null },
      sources: ["mic"],
      client: { kind: "desktop", version: "1.0.0", os: "linux" },
    });
    await client.next("session.state");
    await client.next("ignis.speaking.ended");
    await client.next("ignis.speaking.ended");
    const said = "I took my umbrella today.";
    const say = `${url.replace("ws", "http")}/v1/dev/sessions/${session_id}/say`;
    const response = await fetch(say, {
      method: "POST",
      headers: { authorization: `Bearer ${auth}` },
      body: JSON.stringify({ text: said, speaker_user_id: user, source: "mic" }),
    });
    expect(response.status).toBe(204);
    const updated = await client.next("learning_event.updated");
    expect(updated.payload).toMatchObject({ expression: "umbrella", learning_state: "REINFORCED" });
    await drained();
    const stored = await query(
      urlFor(database),
      `SELECT text, mode, extract(day FROM expires_at - ended_at)::int AS days
         FROM utterances WHERE session_id = '${session_id}'`,
    );
    expect(stored.rows).toEqual([{ text: said, mode: "practice", days: 30 }]);

    expect((await api.post(`/v1/sessions/${session_id}/stop`, auth)).status).toBe(204);
    for (;;) if ((await client.next("session.state")).payload.status === "stopped") break;
    client.socket.close();

    // The same on Windows: nothing the person says is stored (D-085).
    const windows = await create();
    const other = await Client.open(windows.stream_url, auth);
    other.send({
      type: "session.start",
      mode: "practice",
      profile: "team",
      meeting_hint: { calendar_event_id: null, join_code: null },
      sources: ["mic"],
      client: { kind: "desktop", version: "1.0.0", os: "windows" },
    });
    await other.next("session.state");
    await other.next("ignis.speaking.ended");
    await other.next("ignis.speaking.ended");
    await fetch(`${url.replace("ws", "http")}/v1/dev/sessions/${windows.session_id}/say`, {
      method: "POST",
      headers: { authorization: `Bearer ${auth}` },
      body: JSON.stringify({ text: said, speaker_user_id: user, source: "mic" }),
    });
    await Bun.sleep(300);
    await Bun.sleep(100);
    await drained();
    const none = await query(
      urlFor(database),
      `SELECT 1 FROM utterances WHERE session_id = '${windows.session_id}'`,
    );
    expect(none.rows).toEqual([]);
    other.socket.close();

    earlier.client.socket.close();
    await api.close();
    await server.close();
    await publisher.close();
    await sessions.close();
  });
});
