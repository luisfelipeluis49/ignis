// The slow path from a sentence to /me, against real Postgres and Valkey (infra/compose.yaml),
// with a scripted report model. The test makes its own database and its own queue names. Skipped
// without DATABASE_URL and REDIS_URL, except in CI.
//
// Who may read: nobody but the person. Another user, an admin and the same user id in another
// company get nothing.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { type Report, validateDigest, validateReport } from "@ignis/contracts";
import { signToken } from "../src/auth.ts";
import { devId } from "../src/dev/ids.ts";
import { createLog } from "../src/log.ts";
import { newUuid, openStorage } from "../src/storage/index.ts";
import type { Job } from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { ANA, Client, eventually, KEY, START, token } from "./helpers.ts";
import {
  ADIAR,
  CHUVA,
  COLLEAGUE,
  createSlowPathEnv,
  enabled,
  FILLER,
  query,
  reportModel,
  USED,
  WRONG,
} from "./slowpath-helpers.ts";

describe.skipIf(!enabled)("slow path and /me", () => {
  const env = createSlowPathEnv("me");

  beforeAll(() => env.init());
  afterAll(() => env.cleanup());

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
    const other = await env.meeting(ben, devId("usr_ben"));
    const mine = await env.meeting(ana);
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
    await env.drained();

    expect(await env.states(ana)).toEqual({ postpone: "ASSISTED", umbrella: "DISCOVERED" });
    expect((await env.words(ana, "ASSISTED")).map((w) => w.expression)).toEqual(["postpone"]);

    const list = await env.reports(ana);
    expect(list.map((r) => r.report_id)).toEqual([ready.payload.report_id]);
    const report = await env.get<Report>(`/v1/me/reports/${ready.payload.report_id}`, ana);
    expect(validateReport(report.body)).toBe(true);
    expect(report.body.body.mistakes).toHaveLength(1);
    expect(report.body.body.words_needed.map((w) => w.expression).sort()).toEqual([
      "postpone",
      "umbrella",
    ]);

    const digest = await env.get("/v1/me/digest", ana);
    expect(validateDigest(digest.body)).toBe(true);
    expect(digest.body).toMatchObject({ meetings: 1 });

    for (const auth of [ben, admin, elsewhere]) {
      expect(await env.words(auth)).toEqual([]);
      expect(await env.reports(auth)).toEqual([]);
      expect((await env.get(`/v1/me/reports/${ready.payload.report_id}`, auth)).status).toBe(404);
      expect((await env.get("/v1/me/digest", auth)).body).toMatchObject({
        meetings: 0,
        words_needed: [],
        moved: [],
      });
    }
    await other.client.settled();
    expect(other.client.events.map((e) => e.type)).toEqual(["session.state"]);
    other.stop();

    // The other person's words never left the gateway; nothing said is in a log.
    expect(JSON.stringify(env.jobs)).not.toContain("Quokka");
    const stored = await query(env.urlFor(env.database), "SELECT text, user_id FROM utterances");
    expect(stored.rows.map((r) => r.text).sort()).toEqual(
      [ADIAR, USED, FILLER, CHUVA, WRONG].sort(),
    );
    const logs = [...env.gateway.logs, ...env.workerLogs].join("");
    for (const said of ["Quokka", "adiar", "postpone", "slides", "guarda"])
      expect(logs).not.toContain(said);
  });

  it("does not repeat itself when a job comes again", async () => {
    const stopped = env.jobs.find((job) => job.type === "stopped") as Job;
    const calls = env.model.calls.length;
    const before = await env.words(ana);
    await env.queue.publish(stopped);
    await env.drained();
    expect(env.model.calls.length).toBe(calls);
    expect(await env.words(ana)).toEqual(before);
    expect(await env.reports(ana)).toHaveLength(1);
  });

  it("counts a word used on one's own at stop, but not one repeated after a colleague", async () => {
    const next = await env.meeting(ana);
    await next.say("Can you take the umbrella?", "system");
    await next.say("Yes, the umbrella.");
    await next.say("We can postpone the review.");
    next.stop();
    await eventually(
      async () =>
        expect(await env.states(ana)).toEqual({
          postpone: "USED_INDEPENDENTLY",
          umbrella: "DISCOVERED",
        }),
      5000,
    );
    await env.drained();
  });

  it("keeps nothing a Windows client said, and still helps (D-085)", async () => {
    const user = devId("usr_win");
    const auth = token("usr_win");
    for (const [os, kept] of [
      ["windows", false],
      ["unknown", false],
      ["macos", true],
    ] as const) {
      const session = await env.gateway.createSession(auth);
      const client = await Client.open(session.stream_url, auth);
      client.send({ ...START(), client: { kind: "desktop", version: "1.0.0", os } } as never);
      await client.next("session.state");
      env.jobs.length = 0;
      const say = async (text: string, source: "mic" | "system" = "mic") => {
        const body = JSON.stringify({ text, source, speaker_user_id: user });
        await env.gateway.post(`/v1/dev/sessions/${session.session_id}/say`, auth, body);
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
      await eventually(() => expect(env.jobs.some((j) => j.type === "stopped")).toBe(true), 5000);
      await env.drained();
      const types = new Set(env.jobs.map((j) => j.type));
      expect([types.has("sentence"), types.has("other_spoke") && !kept]).toEqual([kept, false]);
      const rows = async (sql: string) => (await query(env.urlFor(env.database), sql)).rows;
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
    const none = openStorage({
      databaseUrl: env.urlFor(env.database, env.login),
      retentionDays: 0,
    });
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
    await env.queue.publish({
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
    await eventually(async () => expect(await env.redis.xlen(env.names.dead)).toBe(1), 8000);
    await env.drained();
    const [entry] = await env.redis.xrange(env.names.dead, "-", "+");
    expect(JSON.parse(entry?.[1][1] ?? "")).toEqual({
      type: "sentence",
      session_id,
      segment_id,
      code: "not_own",
    });
  }, 10_000);

  it("refuses a request that is not valid", async () => {
    expect((await env.get("/v1/me/words?state=MASTERED", ana)).status).toBe(400);
    expect((await env.get("/v1/me/words?cursor=nonsense", ana)).status).toBe(400);
    expect((await env.get("/v1/me/digest?week=2027-W53", ana)).status).toBe(400);
    expect((await env.get("/v1/me/digest?week=2026-W53", ana)).status).toBe(200);
    expect((await env.get("/v1/me/reports/rep_1", ana)).status).toBe(404);
    expect((await env.get("/v1/me/words", "not-a-token")).status).toBe(401);
  });
});
