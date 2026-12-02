// One person's data (AGENTS.md 8.4, 11.3). Every method works on the rows of the scope's user in
// the scope's company, and there is no method that reads anyone else's: an admin is only another
// user here. Row-level security enforces the same in the database.
// Everything here carries what people said: never log arguments, results or error messages.
import type { Card, CardKind, Language, Signal } from "@ignis/contracts";
import type { Intervention } from "../intelligence/types.ts";
import { type Db, type Scope, StorageError, type Tx, uuid } from "./db.ts";
import { learningRepository } from "./repository-learning.ts";
import {
  DAY_MS,
  iso,
  MAX_GUEST_DAYS,
  type ReportSummary,
  type RepoScope,
  type Repository,
  type SceneSummary,
  type SentenceToStore,
  type StoredReport,
  type StoredSentence,
  type WordMoment,
} from "./repository-types.ts";

export type {
  ReportSummary,
  Repository,
  SceneSummary,
  SentenceToStore,
  StoredReport,
  StoredSentence,
  WordMoment,
};

interface InterventionRow {
  id: string;
  session_id: string;
  segment_id: string;
  kind: Intervention["kind"];
  signal: Signal | null;
  target_user_id: string;
  expression: string | null;
  meaning: string | null;
  plain: string | null;
  language: Language | null;
  candidates: Card["candidates"];
  tier: 1 | 2;
  latency_ms: number;
  shown: boolean;
  dropped_reason: Intervention["dropped_reason"];
  created_at: Date;
}

const isCardKind = (kind: Intervention["kind"]): kind is CardKind =>
  kind !== "suggestion" && kind !== "translation";

function toIntervention(row: InterventionRow): Intervention {
  const { id, kind, signal, language, created_at, candidates, ...rest } = row;
  const card: Card | null =
    language && signal && isCardKind(kind)
      ? {
          intervention_id: id,
          kind,
          signal,
          targets: [row.target_user_id],
          expression: row.expression,
          meaning: row.meaning,
          language,
          plain: row.plain,
          // Not stored (11.3 has no column for it): only the card as sent says it.
          meaning_source: null,
          example: null,
          said: null,
          candidates,
          tier: row.tier,
          expires_at: iso(created_at),
        }
      : null;
  return { ...rest, intervention_id: id, kind, signal, created_at: iso(created_at), card };
}

/** Creates a user-scoped repository bound to `scope` for RLS enforcement. */
export function repository(db: Db, scope: Scope, retentionDays: number): Repository {
  const company = uuid(scope.company_id, "company_id");
  const user = uuid(scope.user_id, "user_id");
  const run = <T>(work: (tx: Tx) => Promise<T>) =>
    db.scoped({ company_id: company, user_id: user }, work);
  const own = (id: string, what: string): void => {
    if (id.toLowerCase() !== user)
      throw new StorageError("not_own", `${what} belongs to someone else`);
  };

  /** The company's setting, else the service's (8.4: 0 to 90), and for a guest at most 30. */
  async function keptDays(tx: Tx): Promise<number> {
    const found = await tx.query<{ days: number | null; guest: boolean }>(
      "SELECT (settings->>'retention_days')::int AS days, ignis_is_guest() AS guest FROM companies",
    );
    const days = found.rows[0]?.days ?? retentionDays;
    return found.rows[0]?.guest ? Math.min(days, MAX_GUEST_DAYS) : days;
  }

  const ctx: RepoScope = { company, user, run, own, keptDays };

  return {
    async saveSentence(session_id, sentence) {
      // Only the user's own voice (8.4, 8.5): their microphone, their claimed room seat, or call
      // audio recognised as theirs with their consent (D-056). Nobody else's is ever written.
      const unknown = sentence.source === "system" && sentence.recognised !== true;
      if (unknown || sentence.user_id?.toLowerCase() !== user)
        throw new StorageError("not_own", "only the user's own sentences are stored");
      const id = uuid(sentence.segment_id, "segment_id");
      const session = uuid(session_id, "session_id");
      const meeting = sentence.meeting_id ? uuid(sentence.meeting_id, "meeting_id") : null;
      return run(async (tx) => {
        const days = await keptDays(tx);
        if (days === 0) return "not_stored";
        if (sentence.recognised) {
          // Withdrawn since it was heard: not written.
          const open = await tx.query(
            "SELECT 1 FROM consents WHERE user_id = $1 AND withdrawn_at IS NULL",
            [user],
          );
          if (!open.rowCount) return "not_stored";
        }
        await tx.query(
          `INSERT INTO utterances (company_id, id, session_id, meeting_id, user_id, speaker_label,
             text, language, started_at, ended_at, asr_confidence, expires_at, mode,
             unrecognised_command, recognised)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
           ON CONFLICT (company_id, id) DO NOTHING`,
          [
            company,
            id,
            session,
            meeting,
            user,
            sentence.speaker_label ?? null,
            sentence.text,
            sentence.language,
            new Date(sentence.started_at),
            new Date(sentence.ended_at),
            sentence.asr_confidence,
            new Date(sentence.ended_at + days * DAY_MS),
            sentence.mode ?? "meeting",
            sentence.unrecognised_command === true,
            sentence.recognised === true,
          ],
        );
        return "stored";
      });
    },

    async forgotten(segment_ids) {
      const ids = segment_ids.map((id) => uuid(id, "segment_id"));
      if (!ids.length) return new Set<string>();
      const found = await run((tx) =>
        tx.query<{ segment_id: string }>(
          `SELECT segment_id FROM recognised_lines
            WHERE forgotten_at IS NOT NULL AND segment_id = ANY ($1::uuid[])`,
          [ids],
        ),
      );
      return new Set(found.rows.map((row) => row.segment_id));
    },

    async sentences(session_id) {
      const session = uuid(session_id, "session_id");
      const found = await run((tx) =>
        tx.query(
          `SELECT id, user_id, text, language, started_at, ended_at, asr_confidence, mode
             FROM utterances WHERE session_id = $1 AND expires_at > now()
            ORDER BY ended_at, id`,
          [session],
        ),
      );
      return found.rows.map((row) => ({
        segment_id: row.id,
        source: "mic" as const,
        user_id: row.user_id,
        text: row.text,
        language: row.language,
        started_at: row.started_at.getTime(),
        ended_at: row.ended_at.getTime(),
        asr_confidence: row.asr_confidence,
        mode: row.mode,
      }));
    },

    async guestLines() {
      const found = await run((tx) =>
        tx.query(
          `SELECT id, session_id, meeting_id, text, language, ended_at, expires_at
             FROM utterances
            WHERE user_id = $1 AND expires_at > now() AND ignis_is_guest()
            ORDER BY ended_at DESC, id DESC`,
          [user],
        ),
      );
      return found.rows.map((row) => ({
        segment_id: row.id,
        session_id: row.session_id,
        meeting_id: row.meeting_id,
        at: iso(row.ended_at),
        text: row.text,
        language: row.language,
        expires_at: iso(row.expires_at),
      }));
    },

    async saveIntervention(i) {
      if (i.target_user_id === null) return "not_stored";
      own(i.target_user_id, "the intervention");
      const values = [
        company,
        uuid(i.intervention_id, "intervention_id"),
        uuid(i.session_id, "session_id"),
        uuid(i.segment_id, "segment_id"),
        i.kind,
        i.signal,
        user,
        i.expression,
        i.meaning,
        i.plain,
        i.card?.language ?? null,
        i.card?.candidates ? JSON.stringify(i.card.candidates) : null,
        i.tier,
        Math.round(i.latency_ms),
        i.shown,
        i.dropped_reason,
        i.created_at,
      ];
      return run(async (tx) => {
        const days = await keptDays(tx);
        if (days === 0) return "not_stored";
        values.push(new Date(Date.parse(i.created_at) + days * DAY_MS).toISOString());
        await tx.query(
          `INSERT INTO interventions (company_id, id, session_id, segment_id, kind, signal,
             target_user_id, expression, meaning, plain, language, candidates, tier, latency_ms,
             shown, dropped_reason, created_at, expires_at)
           VALUES (${values.map((_, n) => `$${n + 1}`).join(", ")})
           ON CONFLICT DO NOTHING`,
          values,
        );
        return "stored";
      });
    },

    async interventions(session_id) {
      const session = uuid(session_id, "session_id");
      const found = await run((tx) =>
        tx.query<InterventionRow>(
          `SELECT id, session_id, segment_id, kind, signal, target_user_id, expression, meaning,
                  plain, language, candidates, tier, latency_ms, shown, dropped_reason, created_at
             FROM interventions WHERE session_id = $1 AND expires_at > now()
            ORDER BY created_at, id`,
          [session],
        ),
      );
      return found.rows.map(toIntervention);
    },

    ...learningRepository(ctx),
  };
}
