import { describe, expect, it } from "bun:test";
import { createLog } from "../src/log.ts";
import { newUuid } from "../src/storage/index.ts";
import type { Job } from "../src/workers/queue.ts";
import { recoverOrphanedSessions } from "../src/workers/recovery.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { createMemoryStorage, reportModel, UMBRELLA, USED, WRONG } from "./recovery-helpers.ts";

describe("hard-crash orphan recovery filters", () => {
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
