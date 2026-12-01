// Hard-crash recovery for orphaned meeting sessions (Issue #25, AGENTS.md 8.4, 9.1).
// Finds unended meeting sessions past the stale threshold, reconstructs report inputs and
// stop-time learning proposals from the user's own persisted utterances and interventions,
// triggers the idempotent slowPath "stopped" flow, and marks the session ended as "recovered".
import type { ReportWordNeeded } from "@ignis/contracts";
import { ConfigError } from "../config.ts";
import type { Intervention } from "../intelligence/types.ts";
import { errorCode, type Log } from "../log.ts";
import { meetingProposals, shownExpressions, usedOnYourOwn } from "../memory/index.ts";
import type { LearningProposal, WordCard } from "../memory/types.ts";
import type { ReportOwnSentence } from "../models/types.ts";
import type { Scope, Storage, StoredSentence } from "../storage/index.ts";
import type { Job } from "./queue.ts";

export const DEFAULT_SESSION_MAX_MINUTES = 180;
export const DEFAULT_ORPHAN_GRACE_MINUTES = 15;
export const DEFAULT_ORPHAN_STALE_MS =
  (DEFAULT_SESSION_MAX_MINUTES + DEFAULT_ORPHAN_GRACE_MINUTES) * 60_000;

export type StoppedJob = Extract<Job, { type: "stopped" }>;

export interface RecoveryOptions {
  storage: Storage;
  log: Log;
  /** Runs the slow path's "stopped" handler (or publishes a "stopped" job). */
  triggerStopped: (job: StoppedJob) => Promise<void>;
  /** How long after last activity before an unended meeting session is considered orphaned. */
  staleAfterMs?: number;
  /** Optional gateway lease/liveness check; when true, recovery skips the session. */
  isSessionLive?: (sessionId: string) => Promise<boolean>;
  now?: () => number;
}

export interface RecoverySummary {
  scanned: number;
  recovered: number;
  skipped: number;
  failed: number;
}

function positiveMinutes(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
): number {
  const value = Number(env[name] || fallback);
  if (!Number.isFinite(value) || value <= 0) {
    throw new ConfigError(`${name} must be a positive number of minutes`);
  }
  return value * 60_000;
}

/** Stale threshold for orphan recovery: IGNIS_ORPHAN_STALE_MINUTES, else max session + 15 min. */
export function loadRecoveryStaleMs(env: Record<string, string | undefined>): number {
  if (env.IGNIS_ORPHAN_STALE_MINUTES) {
    return positiveMinutes(env, "IGNIS_ORPHAN_STALE_MINUTES", DEFAULT_SESSION_MAX_MINUTES);
  }
  return (
    positiveMinutes(env, "IGNIS_SESSION_MAX_MINUTES", DEFAULT_SESSION_MAX_MINUTES) +
    DEFAULT_ORPHAN_GRACE_MINUTES * 60_000
  );
}

/** Aggregates shown word hints and asked answers from a user's persisted interventions. */
export function wordsNeededFrom(
  interventions: readonly Intervention[],
  userId: string,
): ReportWordNeeded[] {
  const needed = new Map<string, ReportWordNeeded>();
  for (const { kind, shown, target_user_id, expression, meaning } of interventions) {
    if (kind !== "word_hint" && kind !== "asked_answer") continue;
    if (!shown || target_user_id !== userId || !expression) continue;
    const key = expression.toLowerCase();
    const entry = needed.get(key) ?? { expression, meaning: meaning ?? "", times: 0 };
    entry.times++;
    needed.set(key, entry);
  }
  return [...needed.values()];
}

/** Rebuilds report sentences from persisted own utterances, preserving sentence-level confidence. */
export function reconstructReportSentences(
  sentences: readonly StoredSentence[],
): ReportOwnSentence[] {
  return sentences.map((sentence) => {
    const confidence = sentence.asr_confidence;
    const words =
      confidence === null
        ? []
        : sentence.text
            .split(/\s+/)
            .filter(Boolean)
            .map((text) => ({ text, confidence }));
    return {
      segment_id: sentence.segment_id,
      text: sentence.text,
      language: sentence.language,
      words,
    };
  });
}

/**
 * Idempotently recovers orphaned `mode = 'meeting'` sessions with `ended_at IS NULL`.
 * Reconstructs inputs strictly from the session user's own persisted rows, triggers slowPath
 * "stopped", and marks the session ended with `stop_reason = 'recovered'`.
 */
export async function recoverOrphanedSessions(options: RecoveryOptions): Promise<RecoverySummary> {
  const { storage, log, triggerStopped, isSessionLive } = options;
  const nowMs = (options.now ?? Date.now)();
  const staleAfterMs = options.staleAfterMs ?? DEFAULT_ORPHAN_STALE_MS;
  const staleBefore = new Date(nowMs - staleAfterMs);
  const candidates = await storage.recovery.orphanedSessions(staleBefore);

  let recovered = 0;
  let skipped = 0;
  let failed = 0;

  for (const candidate of candidates) {
    const { company_id, user_id, session_id, meeting_id, started_at } = candidate;
    const scope: Scope = { company_id, user_id };
    try {
      if (isSessionLive && (await isSessionLive(session_id))) {
        skipped++;
        continue;
      }
      if (await storage.forDataJobs(scope).erased(session_id)) {
        await storage.forCompany(scope).endSession(session_id, "recovered");
        if (meeting_id) await storage.recovery.closeOrphanedMeeting(scope, meeting_id);
        skipped++;
        continue;
      }

      const repo = storage.forUser(scope);
      const companyRepo = storage.forCompany(scope);
      const [account, storedSentences, storedInterventions] = await Promise.all([
        companyRepo.account(),
        repo.sentences(session_id),
        repo.interventions(session_id),
      ]);

      const lastActivityMs = Math.max(
        started_at.getTime(),
        ...storedSentences.map((s) => s.ended_at),
        ...storedInterventions.map((i) => Date.parse(i.created_at)),
      );
      if (lastActivityMs > staleBefore.getTime()) {
        skipped++;
        continue;
      }
      if (!account) {
        skipped++;
        continue;
      }

      const segmentIds = [
        ...new Set([
          ...storedSentences.map((s) => s.segment_id),
          ...storedInterventions.map((i) => i.segment_id),
        ]),
      ];
      const gone = await repo.forgotten(segmentIds);
      const sentences = storedSentences.filter(
        (s) => s.mode === "meeting" && !gone.has(s.segment_id.toLowerCase()),
      );
      const interventions = storedInterventions.filter(
        (i) => !gone.has(i.segment_id.toLowerCase()),
      );

      let cards: WordCard[] = [];
      try {
        cards = await repo.cards();
      } catch (error) {
        log("recovery_cards_failed", { session_id, code: errorCode(error) });
      }

      const proposals: LearningProposal[] = [
        ...meetingProposals(interventions, sentences, user_id),
        ...usedOnYourOwn(sentences, shownExpressions(interventions), started_at, {
          user_id,
          cards,
        }),
      ];
      const reportSentences = reconstructReportSentences(sentences);
      const words_needed = wordsNeededFrom(interventions, user_id);

      await triggerStopped({
        scope,
        session_id,
        type: "stopped",
        mode: "meeting",
        learning_language: account.learning_language,
        native_language: account.native_language,
        proposals,
        heard: [],
        quotes: true,
        sentences: reportSentences,
        words_needed,
      });

      await companyRepo.endSession(session_id, "recovered");
      if (meeting_id) {
        await storage.recovery.closeOrphanedMeeting(scope, meeting_id);
      }
      recovered++;
      log("session_recovered", { session_id, company_id, count: reportSentences.length });
    } catch (error) {
      failed++;
      log("recovery_failed", { session_id, company_id, code: errorCode(error) });
    }
  }

  return { scanned: candidates.length, recovered, skipped, failed };
}
