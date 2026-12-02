import { describe, expect, it } from "bun:test";
import type { Language, LearningState, ReportBody } from "@ignis/contracts";
import pg from "pg";
import { devId } from "../src/dev/ids.ts";
import { GatewayCluster, MemoryClusterHub } from "../src/gateway/cluster.ts";
import { SessionRecord, type SlowPathDeps } from "../src/gateway/record.ts";
import { Sessions } from "../src/gateway/sessions.ts";
import type { Intervention } from "../src/intelligence/types.ts";
import { createLog } from "../src/log.ts";
import { applyLearning } from "../src/memory/index.ts";
import { withoutQuotes } from "../src/memory/quotes.ts";
import type { LearningProposal, WordCard } from "../src/memory/types.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import {
  newUuid,
  openStorage,
  type ReportSummary,
  type Storage,
  type StoredReport,
  type StoredSentence,
} from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import type { OrphanedSession } from "../src/storage/recovery.ts";
import type { Job, Notification } from "../src/workers/queue.ts";
import {
  DEFAULT_ORPHAN_STALE_MS,
  loadRecoveryStaleMs,
  recoverOrphanedSessions,
} from "../src/workers/recovery.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { ANA, Client, eventually, START, startGateway, token } from "./helpers.ts";

const ADIAR = "I need to adiar my meeting tomorrow.";
const USED = "Then let us postpone it to Friday.";
const UMBRELLA = "I brought my umbrella today.";
const WRONG = "I finish the slides yesterday.";
const COLLEAGUE = "Quokka zephyr secret.";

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

interface MemoryStoreState {
  retentionDays: number;
  reportsEnabled: boolean;
  reportRetentionMonths: number;
  accounts: Map<
    string,
    {
      user_id: string;
      company_id: string;
      native_language: Language;
      learning_language: Language;
      status: "active" | "deactivated";
    }
  >;
  sessions: Map<
    string,
    {
      company_id: string;
      user_id: string;
      session_id: string;
      meeting_id: string | null;
      mode: "meeting" | "practice";
      started_at: Date;
      ended_at: Date | null;
      stop_reason: string | null;
    }
  >;
  closedMeetings: string[];
  sentences: Map<string, StoredSentence[]>;
  interventions: Map<string, Intervention[]>;
  cards: Map<string, WordCard[]>;
  reports: Map<string, StoredReport[]>;
  forgotten: Set<string>;
  erased: Set<string>;
}

function createMemoryStorage(init?: Partial<MemoryStoreState>): {
  storage: Storage;
  state: MemoryStoreState;
} {
  const state: MemoryStoreState = {
    retentionDays: init?.retentionDays ?? 30,
    reportsEnabled: init?.reportsEnabled ?? true,
    reportRetentionMonths: init?.reportRetentionMonths ?? 12,
    accounts: init?.accounts ?? new Map(),
    sessions: init?.sessions ?? new Map(),
    closedMeetings: init?.closedMeetings ?? [],
    sentences: init?.sentences ?? new Map(),
    interventions: init?.interventions ?? new Map(),
    cards: init?.cards ?? new Map(),
    reports: init?.reports ?? new Map(),
    forgotten: init?.forgotten ?? new Set(),
    erased: init?.erased ?? new Set(),
  };

  const userKey = (company_id: string, user_id: string) => `${company_id}:${user_id}`;

  const storage = {
    forCompany: ({ company_id, user_id }: { company_id: string; user_id: string }) => ({
      account: async () => state.accounts.get(userKey(company_id, user_id)) ?? null,
      settings: async () => ({
        reports_enabled: state.reportsEnabled,
        notice_required: false,
        retention_days: state.retentionDays,
        listener_help_enabled: false,
        listener_help_hours_cap: null,
        report_retention_months: state.reportRetentionMonths,
        audit_retention_months: 24,
      }),
      approvedTerms: async () => [],
      termUses: async () => new Map(),
      colleaguesByEmail: async () => [],
      meetingFor: async () => newUuid(),
      startSession: async (s: {
        session_id: string;
        meeting_id: string | null;
        mode: "meeting" | "practice";
      }) => {
        if (!state.sessions.has(s.session_id)) {
          state.sessions.set(s.session_id, {
            company_id,
            user_id,
            session_id: s.session_id,
            meeting_id: s.meeting_id,
            mode: s.mode,
            started_at: new Date(),
            ended_at: null,
            stop_reason: null,
          });
        }
      },
      endSession: async (session_id: string, stop_reason: string) => {
        const row = state.sessions.get(session_id);
        if (row && row.company_id === company_id && row.user_id === user_id && !row.ended_at) {
          row.ended_at = new Date();
          row.stop_reason = stop_reason;
        }
      },
      countTerms: async () => {},
      endMeeting: async (meeting_id: string) => {
        state.closedMeetings.push(meeting_id);
      },
      listenerSeconds: async () => 0,
      addListenerTime: async () => {},
      companyIntegrations: async () => [],
      myIntegrations: async () => [],
      teamCalendars: async () => [],
    }),
    forUser: ({ company_id, user_id }: { company_id: string; user_id: string }) => {
      const key = userKey(company_id, user_id);
      return {
        saveSentence: async (session_id: string, sentence: StoredSentence) => {
          if (state.retentionDays === 0) return "not_stored" as const;
          const list = state.sentences.get(session_id) ?? [];
          if (!list.some((s) => s.segment_id === sentence.segment_id)) list.push(sentence);
          state.sentences.set(session_id, list);
          return "stored" as const;
        },
        forgotten: async (segment_ids: readonly string[]) =>
          new Set(
            segment_ids.map((id) => id.toLowerCase()).filter((id) => state.forgotten.has(id)),
          ),
        sentences: async (session_id: string) =>
          (state.sentences.get(session_id) ?? []).filter((s) => s.user_id === user_id),
        saveIntervention: async (intervention: Intervention) => {
          if (state.retentionDays === 0 || intervention.target_user_id === null)
            return "not_stored" as const;
          const list = state.interventions.get(intervention.session_id) ?? [];
          if (!list.some((i) => i.intervention_id === intervention.intervention_id))
            list.push(intervention);
          state.interventions.set(intervention.session_id, list);
          return "stored" as const;
        },
        interventions: async (session_id: string) =>
          (state.interventions.get(session_id) ?? []).filter((i) => i.target_user_id === user_id),
        applyLearning: async (session_id: string, proposals: readonly LearningProposal[]) => {
          if (state.erased.has(session_id)) return [];
          const existing = state.cards.get(key) ?? [];
          const changed = applyLearning(proposals, { cards: existing, newId: () => newUuid() });
          if (changed.length > 0) {
            const byId = new Map(existing.map((c) => [c.learning_event_id, c]));
            for (const c of changed) byId.set(c.learning_event_id, c);
            state.cards.set(key, [...byId.values()]);
          }
          return changed;
        },
        cards: async (filter?: LearningState) => {
          const all = state.cards.get(key) ?? [];
          return filter ? all.filter((c) => c.learning_state === filter) : all;
        },
        saveReport: async (session_id: string, body: ReportBody) => {
          if (state.reportRetentionMonths === 0) return { report_id: null, created: false };
          const list = state.reports.get(key) ?? [];
          const existing = list.find((r) => r.session_id === session_id);
          if (existing) return { report_id: existing.report_id, created: false };
          const report_id = newUuid();
          const kept = state.retentionDays > 0 ? body : withoutQuotes(body);
          list.push({ report_id, session_id, created_at: new Date().toISOString(), body: kept });
          state.reports.set(key, list);
          return { report_id, created: true };
        },
        reports: async (): Promise<ReportSummary[]> =>
          (state.reports.get(key) ?? []).map(({ report_id, session_id, created_at }) => ({
            report_id,
            session_id,
            created_at,
          })),
      };
    },
    forDataJobs: () => ({
      erased: async (session_id: string) => state.erased.has(session_id),
    }),
    forPrivacy: () => ({
      shareLine: async () => "none" as const,
      shareMarker: async () => false,
    }),
    recovery: {
      orphanedSessions: async (staleBefore: Date): Promise<OrphanedSession[]> =>
        [...state.sessions.values()]
          .filter(
            (s) =>
              s.mode === "meeting" &&
              s.ended_at === null &&
              s.started_at.getTime() <= staleBefore.getTime(),
          )
          .map(({ company_id, user_id, session_id, meeting_id, started_at }) => ({
            company_id,
            user_id,
            session_id,
            meeting_id,
            started_at,
          })),
      closeOrphanedMeeting: async (
        scope: { company_id: string; user_id: string },
        meetingId: string,
      ) => {
        const hasOpen = [...state.sessions.values()].some(
          (s) =>
            s.company_id === scope.company_id && s.meeting_id === meetingId && s.ended_at === null,
        );
        if (!hasOpen) state.closedMeetings.push(meetingId);
      },
    },
  } as unknown as Storage;

  return { storage, state };
}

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

describe("hard-crash orphan recovery", () => {
  it("loads stale threshold from env with validation", () => {
    expect(loadRecoveryStaleMs({})).toBe(DEFAULT_ORPHAN_STALE_MS);
    expect(loadRecoveryStaleMs({ IGNIS_SESSION_MAX_MINUTES: "60" })).toBe((60 + 15) * 60_000);
    expect(loadRecoveryStaleMs({ IGNIS_ORPHAN_STALE_MINUTES: "10" })).toBe(10 * 60_000);
    expect(() => loadRecoveryStaleMs({ IGNIS_ORPHAN_STALE_MINUTES: "0" })).toThrow();
    expect(() => loadRecoveryStaleMs({ IGNIS_SESSION_MAX_MINUTES: "-1" })).toThrow();
  });

  it("reconstructs report and stop-time learning from persisted utterances and interventions", async () => {
    const company_id = newUuid();
    const user_id = newUuid();
    const session_id = newUuid();
    const meeting_id = newUuid();
    const nowMs = Date.now();
    const startedAt = new Date(nowMs - 200 * 60_000);
    const earlierAt = new Date(startedAt.getTime() - 60 * 60_000).toISOString();

    const seg1 = newUuid();
    const seg2 = newUuid();
    const seg3 = newUuid();
    const seg4 = newUuid();

    const { storage, state } = createMemoryStorage({
      accounts: new Map([
        [
          `${company_id}:${user_id}`,
          {
            user_id,
            company_id,
            native_language: "pt-BR",
            learning_language: "en",
            status: "active",
          },
        ],
      ]),
      sessions: new Map([
        [
          session_id,
          {
            company_id,
            user_id,
            session_id,
            meeting_id,
            mode: "meeting",
            started_at: startedAt,
            ended_at: null,
            stop_reason: null,
          },
        ],
      ]),
      sentences: new Map([
        [
          session_id,
          [
            {
              segment_id: seg1,
              source: "mic",
              user_id,
              text: ADIAR,
              language: "en",
              started_at: startedAt.getTime() + 1000,
              ended_at: startedAt.getTime() + 3000,
              asr_confidence: 0.95,
              mode: "meeting",
            },
            {
              segment_id: seg2,
              source: "mic",
              user_id,
              text: USED,
              language: "en",
              started_at: startedAt.getTime() + 4000,
              ended_at: startedAt.getTime() + 6000,
              asr_confidence: 0.95,
              mode: "meeting",
            },
            {
              segment_id: seg3,
              source: "mic",
              user_id,
              text: UMBRELLA,
              language: "en",
              started_at: startedAt.getTime() + 7000,
              ended_at: startedAt.getTime() + 9000,
              asr_confidence: 0.95,
              mode: "meeting",
            },
            {
              segment_id: seg4,
              source: "mic",
              user_id,
              text: WRONG,
              language: "en",
              started_at: startedAt.getTime() + 10_000,
              ended_at: startedAt.getTime() + 12_000,
              asr_confidence: 0.95,
              mode: "meeting",
            },
          ],
        ],
      ]),
      interventions: new Map([
        [
          session_id,
          [
            {
              intervention_id: newUuid(),
              session_id,
              segment_id: seg1,
              kind: "word_hint",
              signal: "code_switch",
              target_user_id: user_id,
              expression: "postpone",
              meaning: "adiar",
              plain: null,
              tier: 1,
              latency_ms: 40,
              shown: true,
              dropped_reason: null,
              created_at: new Date(startedAt.getTime() + 3100).toISOString(),
              card: {
                intervention_id: newUuid(),
                kind: "word_hint",
                signal: "code_switch",
                targets: [user_id],
                expression: "postpone",
                meaning: "adiar",
                language: "en",
                plain: null,
                meaning_source: null,
                example: null,
                said: null,
                candidates: [],
                tier: 1,
                expires_at: new Date(startedAt.getTime() + 11_100).toISOString(),
              },
            },
            {
              intervention_id: newUuid(),
              session_id,
              segment_id: seg3,
              kind: "word_hint",
              signal: "trails_off",
              target_user_id: user_id,
              expression: "dropped_word",
              meaning: "x",
              plain: null,
              tier: 1,
              latency_ms: 40,
              shown: false,
              dropped_reason: "cooldown",
              created_at: new Date(startedAt.getTime() + 9100).toISOString(),
              card: null,
            },
          ],
        ],
      ]),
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

    const model = reportModel();
    const logs: string[] = [];
    const log = createLog((line) => logs.push(line));
    const handle = slowPath({ storage, model, log });
    const notifications: Notification[] = [];

    const summary = await recoverOrphanedSessions({
      storage,
      log,
      now: () => nowMs,
      triggerStopped: (job) => handle(job, async (n) => void notifications.push(n)),
    });

    expect(summary).toEqual({ scanned: 1, recovered: 1, skipped: 0, failed: 0 });
    expect(state.sessions.get(session_id)?.stop_reason).toBe("recovered");
    expect(state.sessions.get(session_id)?.ended_at).not.toBeNull();
    expect(state.closedMeetings).toEqual([meeting_id]);
    expect(model.calls).toHaveLength(1);

    const cards = await storage.forUser({ company_id, user_id }).cards();
    expect(Object.fromEntries(cards.map((c) => [c.expression, c.learning_state]))).toEqual({
      umbrella: "USED_INDEPENDENTLY",
      postpone: "ASSISTED",
    });

    const key = `${company_id}:${user_id}`;
    const reports = state.reports.get(key) ?? [];
    expect(reports).toHaveLength(1);
    expect(reports[0]?.body.mistakes).toHaveLength(1);
    expect(reports[0]?.body.words_needed).toEqual([
      { expression: "postpone", meaning: "adiar", times: 1 },
    ]);
    expect(notifications.some((n) => n.type === "report.ready")).toBe(true);
    expect(logs.join("")).not.toContain("slides");
    expect(logs.join("")).not.toContain("adiar");

    // Second sweep finds nothing left to recover and never calls the model again.
    const second = await recoverOrphanedSessions({
      storage,
      log,
      now: () => nowMs + 60_000,
      triggerStopped: (job) => handle(job, async () => {}),
    });
    expect(second).toEqual({ scanned: 0, recovered: 0, skipped: 0, failed: 0 });
    expect(model.calls).toHaveLength(1);
  });

  it("skips sessions with recent activity or live gateway leases, and enforces idempotency when report exists", async () => {
    const company_id = newUuid();
    const user_id = newUuid();
    const recentSessionId = newUuid();
    const liveSessionId = newUuid();
    const alreadyReportedId = newUuid();
    const nowMs = Date.now();
    const staleStarted = new Date(nowMs - 200 * 60_000);

    const { storage, state } = createMemoryStorage({
      accounts: new Map([
        [
          `${company_id}:${user_id}`,
          {
            user_id,
            company_id,
            native_language: "pt-BR",
            learning_language: "en",
            status: "active",
          },
        ],
      ]),
      sessions: new Map([
        [
          recentSessionId,
          {
            company_id,
            user_id,
            session_id: recentSessionId,
            meeting_id: null,
            mode: "meeting",
            started_at: staleStarted,
            ended_at: null,
            stop_reason: null,
          },
        ],
        [
          liveSessionId,
          {
            company_id,
            user_id,
            session_id: liveSessionId,
            meeting_id: null,
            mode: "meeting",
            started_at: staleStarted,
            ended_at: null,
            stop_reason: null,
          },
        ],
        [
          alreadyReportedId,
          {
            company_id,
            user_id,
            session_id: alreadyReportedId,
            meeting_id: null,
            mode: "meeting",
            started_at: staleStarted,
            ended_at: null,
            stop_reason: null,
          },
        ],
      ]),
      sentences: new Map([
        [
          recentSessionId,
          [
            {
              segment_id: newUuid(),
              source: "mic",
              user_id,
              text: "Still talking right now.",
              language: "en",
              started_at: nowMs - 60_000,
              ended_at: nowMs - 30_000,
              asr_confidence: 0.9,
              mode: "meeting",
            },
          ],
        ],
        [
          alreadyReportedId,
          [
            {
              segment_id: newUuid(),
              source: "mic",
              user_id,
              text: WRONG,
              language: "en",
              started_at: staleStarted.getTime() + 1000,
              ended_at: staleStarted.getTime() + 2000,
              asr_confidence: 0.95,
              mode: "meeting",
            },
            {
              segment_id: newUuid(),
              source: "mic",
              user_id,
              text: USED,
              language: "en",
              started_at: staleStarted.getTime() + 3000,
              ended_at: staleStarted.getTime() + 4000,
              asr_confidence: 0.95,
              mode: "meeting",
            },
            {
              segment_id: newUuid(),
              source: "mic",
              user_id,
              text: UMBRELLA,
              language: "en",
              started_at: staleStarted.getTime() + 5000,
              ended_at: staleStarted.getTime() + 6000,
              asr_confidence: 0.95,
              mode: "meeting",
            },
          ],
        ],
      ]),
      reports: new Map([
        [
          `${company_id}:${user_id}`,
          [
            {
              report_id: newUuid(),
              session_id: alreadyReportedId,
              created_at: new Date().toISOString(),
              body: {
                my_sentences: [],
                mistakes: [],
                words_needed: [],
                went_well: ["ok"],
                focus_next: "",
              },
            },
          ],
        ],
      ]),
    });

    const model = reportModel();
    const log = createLog(() => {});
    const handle = slowPath({ storage, model, log });

    const summary = await recoverOrphanedSessions({
      storage,
      log,
      now: () => nowMs,
      isSessionLive: async (id) => id === liveSessionId,
      triggerStopped: (job) => handle(job, async () => {}),
    });

    expect(summary).toEqual({ scanned: 3, recovered: 1, skipped: 2, failed: 0 });
    expect(state.sessions.get(recentSessionId)?.ended_at).toBeNull();
    expect(state.sessions.get(liveSessionId)?.ended_at).toBeNull();
    expect(state.sessions.get(alreadyReportedId)?.stop_reason).toBe("recovered");
    // Report already existed -> model must not be called again and no duplicate report created.
    expect(model.calls).toHaveLength(0);
    expect(state.reports.get(`${company_id}:${user_id}`)).toHaveLength(1);
  });

  it("honors forgotten segments, erased sessions, and 0-retention", async () => {
    const company_id = newUuid();
    const user_id = newUuid();
    const forgottenSessionId = newUuid();
    const erasedSessionId = newUuid();
    const zeroRetentionSessionId = newUuid();
    const nowMs = Date.now();
    const staleStarted = new Date(nowMs - 200 * 60_000);
    const forgottenSeg = newUuid();
    const keptSeg = newUuid();

    const { storage, state } = createMemoryStorage({
      accounts: new Map([
        [
          `${company_id}:${user_id}`,
          {
            user_id,
            company_id,
            native_language: "pt-BR",
            learning_language: "en",
            status: "active",
          },
        ],
      ]),
      sessions: new Map([
        [
          forgottenSessionId,
          {
            company_id,
            user_id,
            session_id: forgottenSessionId,
            meeting_id: null,
            mode: "meeting",
            started_at: staleStarted,
            ended_at: null,
            stop_reason: null,
          },
        ],
        [
          erasedSessionId,
          {
            company_id,
            user_id,
            session_id: erasedSessionId,
            meeting_id: null,
            mode: "meeting",
            started_at: staleStarted,
            ended_at: null,
            stop_reason: null,
          },
        ],
        [
          zeroRetentionSessionId,
          {
            company_id,
            user_id,
            session_id: zeroRetentionSessionId,
            meeting_id: null,
            mode: "meeting",
            started_at: staleStarted,
            ended_at: null,
            stop_reason: null,
          },
        ],
      ]),
      sentences: new Map([
        [
          forgottenSessionId,
          [
            {
              segment_id: forgottenSeg,
              source: "mic",
              user_id,
              text: WRONG,
              language: "en",
              started_at: staleStarted.getTime() + 1000,
              ended_at: staleStarted.getTime() + 2000,
              asr_confidence: 0.95,
              mode: "meeting",
            },
            {
              segment_id: keptSeg,
              source: "mic",
              user_id,
              text: USED,
              language: "en",
              started_at: staleStarted.getTime() + 3000,
              ended_at: staleStarted.getTime() + 4000,
              asr_confidence: 0.95,
              mode: "meeting",
            },
          ],
        ],
      ]),
      interventions: new Map([
        [
          forgottenSessionId,
          [
            {
              intervention_id: newUuid(),
              session_id: forgottenSessionId,
              segment_id: forgottenSeg,
              kind: "word_hint",
              signal: "code_switch",
              target_user_id: user_id,
              expression: "forgotten_word",
              meaning: "x",
              plain: null,
              tier: 1,
              latency_ms: 10,
              shown: true,
              dropped_reason: null,
              created_at: new Date(staleStarted.getTime() + 2100).toISOString(),
              card: {
                intervention_id: newUuid(),
                kind: "word_hint",
                signal: "code_switch",
                targets: [user_id],
                expression: "forgotten_word",
                meaning: "x",
                language: "en",
                plain: null,
                meaning_source: null,
                example: null,
                said: null,
                candidates: [],
                tier: 1,
                expires_at: new Date(staleStarted.getTime() + 10_000).toISOString(),
              },
            },
          ],
        ],
      ]),
      forgotten: new Set([forgottenSeg.toLowerCase()]),
      erased: new Set([erasedSessionId]),
    });

    const triggered: Job[] = [];
    const model = reportModel();
    const log = createLog(() => {});
    const handle = slowPath({ storage, model, log });

    const summary = await recoverOrphanedSessions({
      storage,
      log,
      now: () => nowMs,
      triggerStopped: async (job) => {
        triggered.push(job);
        await handle(job, async () => {});
      },
    });

    expect(summary).toEqual({ scanned: 3, recovered: 2, skipped: 1, failed: 0 });
    expect(state.sessions.get(erasedSessionId)?.stop_reason).toBe("recovered");
    expect(state.sessions.get(forgottenSessionId)?.stop_reason).toBe("recovered");
    expect(state.sessions.get(zeroRetentionSessionId)?.stop_reason).toBe("recovered");

    // Erased session never reached triggerStopped.
    expect(triggered.some((j) => j.session_id === erasedSessionId)).toBe(false);

    // Forgotten segment was stripped before triggerStopped ran.
    const forgottenJob = triggered.find((j) => j.session_id === forgottenSessionId);
    expect(forgottenJob?.type).toBe("stopped");
    if (forgottenJob?.type === "stopped") {
      expect(forgottenJob.sentences.map((s) => s.segment_id)).toEqual([keptSeg]);
      expect(forgottenJob.words_needed).toEqual([]);
      expect(forgottenJob.proposals).toEqual([]);
    }
    expect(model.calls).toHaveLength(0);
    expect(state.reports.get(`${company_id}:${user_id}`) ?? []).toHaveLength(0);
  });
});

const adminUrl = process.env.DATABASE_URL;
const pgEnabled = Boolean(adminUrl) || process.env.CI === "true";

describe.skipIf(!pgEnabled)("orphan recovery against Postgres (0033)", () => {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_rec_${suffix}`;
  const login = `ignis_rec_app_${suffix}`;
  const PASSWORD = "ignis_test_only";

  const urlFor = (db: string, user?: string): string => {
    const url = new URL(adminUrl as string);
    url.pathname = `/${db}`;
    if (user) {
      url.username = user;
      url.password = PASSWORD;
    }
    return url.toString();
  };

  const query = async (url: string, sql: string, values: unknown[] = []) => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      return await client.query(sql, values);
    } finally {
      await client.end();
    }
  };

  it("recovers orphaned Postgres sessions via RLS-safe SECURITY DEFINER discovery and prevents duplicate reports", async () => {
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    let storage: Storage | undefined;
    try {
      await migrate(urlFor(database));
      await query(
        urlFor(database),
        `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
      );
      const companyId = newUuid();
      const userId = newUuid();
      const meetingId = newUuid();
      const sessionId = newUuid();
      const activeSessionId = newUuid();
      const practiceSessionId = newUuid();
      const deviceSessionId = newUuid();
      const deviceId = newUuid();
      const nowMs = Date.now();
      const staleAt = new Date(nowMs - 200 * 60_000);

      await query(
        urlFor(database),
        "INSERT INTO companies (id, name, plan, region) VALUES ($1, 'Recovery Co', 'team', 'sa-east-1')",
        [companyId],
      );
      await query(
        urlFor(database),
        `INSERT INTO users (company_id, id, email, display_name, native_language, learning_language, role)
         VALUES ($1, $2, 'rec@recovery.test', 'Rec', 'pt-BR', 'en', 'member')`,
        [companyId, userId],
      );
      await query(
        urlFor(database),
        `INSERT INTO devices (company_id, id, kind, name) VALUES ($1, $2, 'room', 'Room 1')`,
        [companyId, deviceId],
      );
      await query(
        urlFor(database),
        `INSERT INTO meetings (company_id, id, profile, language_pair, started_at)
         VALUES ($1, $2, 'team', 'en__pt-BR', $3)`,
        [companyId, meetingId, staleAt],
      );
      await query(
        urlFor(database),
        `INSERT INTO sessions (company_id, id, meeting_id, user_id, mode, started_at)
         VALUES
           ($1, $2, $3, $4, 'meeting', $5),
           ($1, $6, NULL, $4, 'meeting', $7),
           ($1, $8, NULL, $4, 'practice', $5)`,
        [
          companyId,
          sessionId,
          meetingId,
          userId,
          staleAt,
          activeSessionId,
          new Date(nowMs - 5 * 60_000),
          practiceSessionId,
        ],
      );
      await query(
        urlFor(database),
        `INSERT INTO sessions (company_id, id, meeting_id, device_id, user_id, mode, started_at)
         VALUES ($1, $2, $3, $4, NULL, 'meeting', $5)`,
        [companyId, deviceSessionId, meetingId, deviceId, staleAt],
      );

      storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30 });
      const scope = { company_id: companyId, user_id: userId };
      const repo = storage.forUser(scope);

      const seg1 = newUuid();
      const seg2 = newUuid();
      const seg3 = newUuid();
      for (const [id, text, offset] of [
        [seg1, ADIAR, 1000],
        [seg2, USED, 3000],
        [seg3, WRONG, 5000],
      ] as const) {
        await repo.saveSentence(sessionId, {
          segment_id: id,
          source: "mic",
          user_id: userId,
          text,
          language: "en",
          started_at: staleAt.getTime() + offset,
          ended_at: staleAt.getTime() + offset + 1000,
          asr_confidence: 0.95,
          meeting_id: meetingId,
          mode: "meeting",
        });
      }
      await repo.saveIntervention({
        intervention_id: newUuid(),
        session_id: sessionId,
        segment_id: seg1,
        kind: "word_hint",
        signal: "code_switch",
        target_user_id: userId,
        expression: "postpone",
        meaning: "adiar",
        plain: null,
        tier: 1,
        latency_ms: 30,
        shown: true,
        dropped_reason: null,
        created_at: new Date(staleAt.getTime() + 2100).toISOString(),
        card: {
          intervention_id: newUuid(),
          kind: "word_hint",
          signal: "code_switch",
          targets: [userId],
          expression: "postpone",
          meaning: "adiar",
          language: "en",
          plain: null,
          meaning_source: null,
          example: null,
          said: null,
          candidates: [],
          tier: 1,
          expires_at: new Date(staleAt.getTime() + 10_000).toISOString(),
        },
      });

      const model = reportModel();
      const log = createLog(() => {});
      const handle = slowPath({ storage, model, log });

      const summary = await recoverOrphanedSessions({
        storage,
        log,
        now: () => nowMs,
        triggerStopped: (job) => handle(job, async () => {}),
      });

      expect(summary).toEqual({ scanned: 1, recovered: 1, skipped: 0, failed: 0 });
      expect(model.calls).toHaveLength(1);

      const sessionRow = await query(
        urlFor(database),
        "SELECT stop_reason, ended_at FROM sessions WHERE id = $1",
        [sessionId],
      );
      expect(sessionRow.rows[0]?.stop_reason).toBe("recovered");
      expect(sessionRow.rows[0]?.ended_at).not.toBeNull();

      // Meeting remains open because the device session still has ended_at IS NULL.
      const meetingRow = await query(
        urlFor(database),
        "SELECT ended_at FROM meetings WHERE id = $1",
        [meetingId],
      );
      expect(meetingRow.rows[0]?.ended_at).toBeNull();

      const reports = await repo.reports();
      expect(reports).toHaveLength(1);
      const cards = await repo.cards();
      expect(Object.fromEntries(cards.map((c) => [c.expression, c.learning_state]))).toEqual({
        postpone: "ASSISTED",
      });

      // Second sweep finds nothing to recover.
      const second = await recoverOrphanedSessions({
        storage,
        log,
        now: () => nowMs + 60_000,
        triggerStopped: (job) => handle(job, async () => {}),
      });
      expect(second).toEqual({ scanned: 0, recovered: 0, skipped: 0, failed: 0 });
      expect(model.calls).toHaveLength(1);

      await eventually(async () => expect(reports).toHaveLength(1));
    } finally {
      await storage?.close();
      await query(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
    }
  });
});
