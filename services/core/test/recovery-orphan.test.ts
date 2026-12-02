import { describe, expect, it } from "bun:test";
import { createLog } from "../src/log.ts";
import { newUuid } from "../src/storage/index.ts";
import type { Notification } from "../src/workers/queue.ts";
import {
  DEFAULT_ORPHAN_STALE_MS,
  loadRecoveryStaleMs,
  recoverOrphanedSessions,
} from "../src/workers/recovery.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import {
  ADIAR,
  createMemoryStorage,
  reportModel,
  UMBRELLA,
  USED,
  WRONG,
} from "./recovery-helpers.ts";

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
});
