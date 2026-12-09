import { describe, expect, it } from "bun:test";
import { devId } from "../src/dev/ids.ts";
import { GatewayCluster, MemoryClusterHub } from "../src/gateway/cluster.ts";
import { SessionRecord, type SlowPathDeps } from "../src/gateway/record.ts";
import { Sessions } from "../src/gateway/sessions.ts";
import { createLog } from "../src/log.ts";
import { newUuid } from "../src/storage/index.ts";
import type { Job, Notification } from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { ANA, Client, START, startGateway, token } from "./helpers.ts";
import {
  ADIAR,
  COLLEAGUE,
  createMemoryStorage,
  reportModel,
  UMBRELLA,
  USED,
  WRONG,
} from "./recovery-helpers.ts";

describe("graceful shutdown draining", () => {
  it("drains active SessionRecord on gateway.close() and preserves reports and stop-time learning", async () => {
    const company_id = devId("cmp_dev");
    const user_id = ANA;
    const earlierAt = new Date(Date.now() - 60 * 60_000).toISOString();
    const { storage, state } = createMemoryStorage({
      cards: new Map([
        [
          `${company_id}:${user_id}`,
          [
            {
              learning_event_id: newUuid(),
              user_id,
              language: "en",
              expression: "umbrella",
              meaning: "guarda-chuva",
              first_signal: "code_switch",
              learning_state: "DISCOVERED",
              state_history: [{ learning_state: "DISCOVERED", at: earlierAt }],
              moments: 1,
              moment_segments: [newUuid()],
              last_moment_at: earlierAt,
            },
          ],
        ],
      ]),
    });

    const jobs: Job[] = [];
    const queue = {
      publish: async (job: Job) => {
        jobs.push(job);
      },
      subscribe: async () => {},
      close: async () => {},
    };

    const gateway = await startGateway("dev", undefined, {
      slow: { queue, storage },
    });

    const auth = token("usr_ana");
    const created = await gateway.createSession(auth);
    const client = await Client.open(created.stream_url, auth);
    await client.start();

    const say = async (text: string, source: "mic" | "system" = "mic") => {
      await gateway.post(
        `/v1/dev/sessions/${created.session_id}/say`,
        auth,
        JSON.stringify({ text, source, speaker_user_id: user_id }),
      );
      await client.next("transcript.line");
    };

    await say(ADIAR);
    await client.next("card.shown");
    await say(USED);
    await say(COLLEAGUE, "system");
    await say(UMBRELLA);
    await say(WRONG);

    // Gateway receives SIGTERM / closes mid-meeting without session.stop.
    await gateway.close();

    // Stopped job and endSession("shutdown") were flushed before close() resolved.
    expect(state.sessions.get(created.session_id)?.stop_reason).toBe("shutdown");
    const stoppedJob = jobs.find((j) => j.type === "stopped");
    expect(stoppedJob).toBeDefined();
    if (stoppedJob?.type === "stopped") {
      expect(stoppedJob.quotes).toBe(true);
      expect(stoppedJob.sentences.map((s) => s.text)).toEqual([ADIAR, USED, UMBRELLA, WRONG]);
      expect(stoppedJob.words_needed).toEqual([
        { expression: "postpone", meaning: "adiar", times: 1 },
      ]);
      expect(stoppedJob.proposals.map((p) => p.kind).sort()).toEqual([
        "hint_shown",
        "used_on_your_own",
        "used_with_help",
      ]);
    }
    expect(JSON.stringify(jobs)).not.toContain("Quokka");

    // Process queued jobs through slowPath: report + stop-time learning states are preserved.
    const handle = slowPath({ storage, model: reportModel(), log: createLog(() => {}) });
    const notifications: Notification[] = [];
    for (const job of jobs) {
      await handle(job, async (n) => void notifications.push(n));
    }

    const cards = await storage.forUser({ company_id, user_id }).cards();
    expect(Object.fromEntries(cards.map((c) => [c.expression, c.learning_state]))).toEqual({
      umbrella: "USED_INDEPENDENTLY",
      postpone: "ASSISTED",
    });
    const reports = await storage.forUser({ company_id, user_id }).reports();
    expect(reports).toHaveLength(1);
    expect(notifications.some((n) => n.type === "report.ready")).toBe(true);
  });

  it("preserves quote-free report and stop-time learning on shutdown when this.text === false (Windows)", async () => {
    const company_id = devId("cmp_dev");
    const user_id = ANA;
    const earlierAt = new Date(Date.now() - 60 * 60_000).toISOString();
    const { storage, state } = createMemoryStorage({
      cards: new Map([
        [
          `${company_id}:${user_id}`,
          [
            {
              learning_event_id: newUuid(),
              user_id,
              language: "en",
              expression: "umbrella",
              meaning: "guarda-chuva",
              first_signal: "code_switch",
              learning_state: "DISCOVERED",
              state_history: [{ learning_state: "DISCOVERED", at: earlierAt }],
              moments: 1,
              moment_segments: [newUuid()],
              last_moment_at: earlierAt,
            },
          ],
        ],
      ]),
    });

    const jobs: Job[] = [];
    const queue = {
      publish: async (job: Job) => {
        jobs.push(job);
      },
      subscribe: async () => {},
      close: async () => {},
    };

    const gateway = await startGateway("dev", undefined, {
      slow: { queue, storage },
    });

    const auth = token("usr_ana");
    const created = await gateway.createSession(auth);
    const client = await Client.open(created.stream_url, auth);
    client.send({
      ...START(),
      client: { kind: "desktop", version: "1.0.0", os: "windows" },
    } as never);
    await client.next("session.state");

    const say = async (text: string, source: "mic" | "system" = "mic") => {
      await gateway.post(
        `/v1/dev/sessions/${created.session_id}/say`,
        auth,
        JSON.stringify({ text, source, speaker_user_id: user_id }),
      );
      await client.next("transcript.line");
    };

    await say(ADIAR);
    await client.next("card.shown");
    await say(USED);
    await say(UMBRELLA);
    await say(WRONG);

    expect(jobs.some((j) => j.type === "sentence" || j.type === "other_spoke")).toBe(false);

    // Shut down mid-meeting without session.stop.
    await gateway.close();

    expect(state.sessions.get(created.session_id)?.stop_reason).toBe("shutdown");
    const stoppedJob = jobs.find((j) => j.type === "stopped");
    expect(stoppedJob).toBeDefined();
    if (stoppedJob?.type === "stopped") {
      expect(stoppedJob.quotes).toBe(false);
      expect(stoppedJob.heard).toEqual([]);
      expect(stoppedJob.sentences.map((s) => s.text)).toEqual([ADIAR, USED, UMBRELLA, WRONG]);
      expect(stoppedJob.words_needed).toEqual([
        { expression: "postpone", meaning: "adiar", times: 1 },
      ]);
      expect(stoppedJob.proposals.map((p) => p.kind).sort()).toEqual([
        "hint_shown",
        "used_on_your_own",
        "used_with_help",
      ]);
    }

    const handle = slowPath({ storage, model: reportModel(), log: createLog(() => {}) });
    for (const job of jobs) {
      await handle(job, async () => {});
    }

    const cards = await storage.forUser({ company_id, user_id }).cards();
    expect(Object.fromEntries(cards.map((c) => [c.expression, c.learning_state]))).toEqual({
      umbrella: "USED_INDEPENDENTLY",
      postpone: "ASSISTED",
    });
    const key = `${company_id}:${user_id}`;
    const storedReports = state.reports.get(key) ?? [];
    expect(storedReports).toHaveLength(1);
    expect(storedReports[0]?.body).toMatchObject({
      my_sentences: [],
      mistakes: [{ kind: "grammar", topic: "verb_tense", said: "", better: "", why: "" }],
      words_needed: [{ expression: "postpone", meaning: "adiar", times: 1 }],
      went_well: [],
      focus_next: "",
    });
  });

  it("bounds sessions.close() with a timeout when draining hangs", async () => {
    const logs: string[] = [];
    const hub = new MemoryClusterHub();
    const cluster = new GatewayCluster(hub.connect());
    const neverResolves = new Promise<never>(() => {});
    const hangingSlow = {
      queue: {
        publish: () => neverResolves,
        subscribe: async () => {},
        close: async () => {},
      },
      storage: {
        forUser: () => ({ cards: () => neverResolves }),
        forCompany: () => ({
          startSession: async () => {},
          endSession: () => neverResolves,
          countTerms: async () => {},
          endMeeting: async () => {},
        }),
      },
    } as unknown as SlowPathDeps;

    const { FakeAsr } = await import("../src/asr/fake.ts");
    const sessions = new Sessions(
      new FakeAsr(),
      createLog((line) => logs.push(line)),
      Date.now,
      undefined,
      undefined,
      undefined,
      hangingSlow,
      undefined,
      undefined,
      undefined,
      cluster,
    );
    const session = await sessions.create(
      { company_id: devId("cmp_dev"), user_id: ANA, role: "member" },
      { user_id: ANA, display_name: "Ana", native_language: "pt-BR", learning_language: "en" },
    );
    expect(session).not.toBeNull();
    session?.record?.begin("meeting");
    session?.record?.joined(null, []);

    const started = performance.now();
    await sessions.close(50);
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(500);
    expect(logs.join("")).toContain("shutdown_drain_timeout");

    // Creating new sessions is refused once closing has started.
    const afterClose = await sessions.create(
      { company_id: devId("cmp_dev"), user_id: ANA, role: "member" },
      { user_id: ANA, display_name: "Ana", native_language: "pt-BR", learning_language: "en" },
    );
    expect(afterClose).toBeNull();
  });

  it("flushes pending in-flight sentence publishes inside SessionRecord.finish()", async () => {
    let releaseSentence!: () => void;
    const sentenceGate = new Promise<void>((resolve) => {
      releaseSentence = resolve;
    });
    const published: string[] = [];
    const queue = {
      publish: async (job: Job) => {
        if (job.type === "sentence") await sentenceGate;
        published.push(job.type);
      },
      subscribe: async () => {},
      close: async () => {},
    };
    const { storage } = createMemoryStorage();
    const record = new SessionRecord(
      { queue, storage },
      createLog(() => {}),
      { company_id: newUuid(), user_id: ANA },
      newUuid(),
      () => ({
        user_id: ANA,
        display_name: "Ana",
        native_language: "pt-BR",
        learning_language: "en",
      }),
    );
    record.client({ kind: "desktop", version: "1.0.0", os: "linux" });
    record.begin("meeting");
    record.joined(null, []);
    record.heard({
      source: "mic",
      words: [{ text: "hello", startMs: 0, endMs: 100, confidence: 0.9 }],
      ago: () => undefined,
      line: {
        segment_id: newUuid(),
        speaker: { user_id: ANA, label: "Ana" },
        text: "hello",
        language: "en",
        at: new Date().toISOString(),
        final: true,
      },
    });

    let finished = false;
    const finishing = record.finish("shutdown").then(() => {
      finished = true;
    });
    await Bun.sleep(20);
    expect(finished).toBe(false);
    releaseSentence();
    await finishing;
    expect(finished).toBe(true);
    expect(published).toContain("sentence");
    expect(published).toContain("stopped");
  });

  it("leaves ended_at NULL when publishing the stopped job fails so orphan recovery can recover it", async () => {
    const events: { event: string; fields?: Record<string, unknown> }[] = [];
    const { storage, state } = createMemoryStorage();
    const company_id = newUuid();
    const sessionId = newUuid();
    const okSessionId = newUuid();
    const queue = {
      publish: async (job: Job) => {
        if (job.type === "stopped" && job.session_id === sessionId) {
          throw Object.assign(new Error("redis unavailable"), { code: "ECONNREFUSED" });
        }
      },
      subscribe: async () => {},
      close: async () => {},
    };
    const log = createLog((line) => events.push(JSON.parse(line)));
    const person = () => ({
      user_id: ANA,
      display_name: "Ana",
      native_language: "pt-BR" as const,
      learning_language: "en" as const,
    });

    const failedRecord = new SessionRecord(
      { queue, storage },
      log,
      { company_id, user_id: ANA },
      sessionId,
      person,
    );
    failedRecord.client({ kind: "desktop", version: "1.0.0", os: "linux" });
    failedRecord.begin("meeting");
    failedRecord.joined(null, []);
    await failedRecord.finish("user");

    expect(events.some((e) => e.event === "queue_failed")).toBe(true);
    expect(state.sessions.get(sessionId)?.ended_at).toBeNull();

    const okRecord = new SessionRecord(
      { queue, storage },
      log,
      { company_id, user_id: ANA },
      okSessionId,
      person,
    );
    okRecord.client({ kind: "desktop", version: "1.0.0", os: "linux" });
    okRecord.begin("meeting");
    okRecord.joined(null, []);
    await okRecord.finish("user");

    expect(state.sessions.get(okSessionId)?.ended_at).not.toBeNull();
  });
});
