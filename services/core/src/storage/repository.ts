// One person's data (AGENTS.md 8.4, 11.3). Every method works on the rows of the scope's user in
// the scope's company, and there is no method that reads anyone else's: an admin is only another
// user here. Row-level security enforces the same in the database.
// Everything here carries what people said: never log arguments, results or error messages.
import type {
  Card,
  CardKind,
  FeedbackVerdict,
  GuestLine,
  Language,
  LearningState,
  ReportBody,
  ReportMistake,
  SessionMode,
  Signal,
} from "@ignis/contracts";
import { words } from "../intelligence/text.ts";
import type { Intervention } from "../intelligence/types.ts";
import { applyLearning } from "../memory/index.ts";
import { withoutQuotes } from "../memory/quotes.ts";
import type { LearningProposal, Utterance, WordCard } from "../memory/types.ts";
import { type Db, newUuid, type Scope, StorageError, type Tx, uuid } from "./db.ts";

/** A finished sentence to keep. `started_at` and `ended_at` are epoch milliseconds. */
export interface SentenceToStore extends Utterance {
  started_at: number;
  asr_confidence: number | null;
  speaker_label?: string | null;
  meeting_id?: string | null;
  /** "meeting" when absent. Both are kept for the same days (D-031). */
  mode?: SessionMode;
  /** Names Ignis and was not understood (7.9): its owner's own data, kept like any sentence. */
  unrecognised_command?: boolean;
  /**
   * This person's voice, recognised in call audio or a room with their consent (D-056): kept for
   * them only while the consent stands.
   */
  recognised?: boolean;
}

export interface StoredSentence extends Utterance {
  user_id: string;
  started_at: number;
  asr_confidence: number | null;
  mode: SessionMode;
}

export interface WordMoment {
  session_id: string;
  segment_id: string;
  expression: string;
  meaning: string | null;
  language: Language;
  signal: Signal;
  heard: string | null;
  at: string;
}

export interface ReportSummary {
  report_id: string;
  session_id: string;
  created_at: string;
}

export interface StoredReport extends ReportSummary {
  body: ReportBody;
}

/** What is kept of a practice scene (7.5): no line anybody said. */
export interface SceneSummary {
  session_id: string;
  language: Language;
  person_name: string;
  person_role: string;
  topic_id: string;
  /** The target expressions. */
  targets: string[];
}

export interface Repository {
  /**
   * Keeps one sentence of the user's own microphone, and refuses any other (`not_own`). With a
   * retention of 0 days nothing is written ("not_stored").
   */
  saveSentence(session_id: string, sentence: SentenceToStore): Promise<"stored" | "not_stored">;
  /** Those of these sentences that withdrawing voice consent has taken back (D-065). */
  forgotten(segment_ids: readonly string[]): Promise<Set<string>>;
  /** The user's unexpired sentences of one session, oldest first. */
  sentences(session_id: string): Promise<StoredSentence[]>;
  /**
   * A guest's own unexpired sentences, newest first (D-091). Empty for anybody who is not a
   * guest: the database is asked, not the token.
   */
  guestLines(): Promise<GuestLine[]>;
  /**
   * Records a card of the user's, shown or dropped, once per `intervention_id`, for as long as
   * their sentences are kept. A card with no target (it may hold other people's words) is never
   * written, nor is any with a retention of 0 days ("not_stored").
   */
  saveIntervention(intervention: Intervention): Promise<"stored" | "not_stored">;
  /**
   * The records aimed at the user. `card` is rebuilt from the stored columns for the learning
   * rules (language and candidates): never send it to a client.
   */
  interventions(session_id: string): Promise<Intervention[]>;
  /**
   * `applyLearning` against the stored cards, with their rows locked: the same segment again
   * changes nothing and no state goes down. Returns the cards created or changed. A use of a
   * word that has no card yet is ignored, so apply hints no later than uses. `heard` maps a
   * segment id to what was said there.
   */
  applyLearning(
    session_id: string,
    proposals: readonly LearningProposal[],
    heard?: ReadonlyMap<string, string>,
  ): Promise<WordCard[]>;
  /** The user's word cards, newest first. Send `toLearningEvent(card)` on the wire. */
  cards(state?: LearningState): Promise<WordCard[]>;
  /** The user's word moments, oldest first. */
  moments(filter?: { session_id?: string; since?: Date }): Promise<WordMoment[]>;
  /**
   * One report per session: a second one is not written (`created` false). With a sentence
   * retention of 0 days it is kept without quotes (D-088).
   */
  saveReport(
    session_id: string,
    body: ReportBody,
    created_at?: Date,
  ): Promise<{ report_id: string | null; created: boolean }>;
  /** The user's reports within the company's report retention, newest first. */
  reports(): Promise<ReportSummary[]>;
  report(report_id: string): Promise<StoredReport | null>;
  /** The mistakes of the user's newest `reports` reports, newest report first. */
  recentMistakes(reports: number): Promise<ReportMistake[]>;
  /** Kept for 30 days. One scene per session: a second one is not written. */
  saveScene(scene: SceneSummary, created_at?: Date): Promise<void>;
  /** The user's scenes of the last 30 days, newest first. */
  recentScenes(): Promise<SceneSummary[]>;
  /** False when the user has no such intervention. */
  saveFeedback(intervention_id: string, verdict: FeedbackVerdict): Promise<boolean>;
}

const iso = (at: Date): string => at.toISOString();
const DAY_MS = 86_400_000;
const SCENE_DAYS = 30;
/** A guest's sentences, and any card for them, are kept no longer than this (D-015). */
const MAX_GUEST_DAYS = 30;

interface CardRow {
  id: string;
  user_id: string;
  language: Language;
  expression: string;
  expression_key: string;
  meaning: string;
  first_signal: Signal;
  learning_state: LearningState;
  state_history: WordCard["state_history"];
  last_moment_at: Date;
  moment_segments: string[];
}

// `moments` and `moment_segments` are the word_moments of the card.
const CARDS = `
  SELECT e.id, e.user_id, e.language, e.expression, e.expression_key, e.meaning, e.first_signal,
         e.learning_state, e.state_history, e.last_moment_at,
         ARRAY(SELECT m.segment_id::text FROM word_moments m
                WHERE m.user_id = e.user_id AND m.language = e.language
                  AND m.expression_key = e.expression_key
                ORDER BY m.at, m.id) AS moment_segments
    FROM learning_events e`;

const toCard = (row: CardRow): WordCard => ({
  learning_event_id: row.id,
  user_id: row.user_id,
  language: row.language,
  expression: row.expression,
  meaning: row.meaning,
  first_signal: row.first_signal,
  learning_state: row.learning_state,
  state_history: row.state_history,
  moments: row.moment_segments.length,
  moment_segments: row.moment_segments,
  last_moment_at: iso(row.last_moment_at),
});

/** As the learning rules compare expressions. */
const expressionKey = (expression: string): string => words(expression).join(" ");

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

  async function loadCard(tx: Tx, language: Language, key: string): Promise<WordCard | null> {
    const found = await tx.query<CardRow>(
      `${CARDS} WHERE e.language = $1 AND e.expression_key = $2 FOR UPDATE OF e`,
      [language, key],
    );
    return found.rows[0] ? toCard(found.rows[0]) : null;
  }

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

    async applyLearning(session_id, proposals, heard) {
      const session = uuid(session_id, "session_id");
      const byCard = new Map<string, LearningProposal[]>();
      for (const proposal of proposals) {
        own(proposal.user_id, "the proposal");
        uuid(proposal.segment_id, "segment_id");
        const key = expressionKey(proposal.expression);
        if (key === "") continue;
        const group = JSON.stringify([proposal.language, key]);
        const p = { ...proposal, user_id: user, segment_id: proposal.segment_id.toLowerCase() };
        byCard.set(group, [...(byCard.get(group) ?? []), p]);
      }
      if (byCard.size === 0) return [];

      return run(async (tx) => {
        const changed: WordCard[] = [];
        // Before any row lock: the person may have deleted this session's data (0018).
        const erased = await tx.query("SELECT ignis_erased($1) AS erased", [session]);
        if (erased.rows[0]?.erased) return changed;
        // With no sentence retention, nothing of what was said is kept with a moment (D-088).
        const keepsHeard = (await keptDays(tx)) > 0;
        // Locks in a fixed order, so that two writers cannot deadlock.
        for (const group of [...byCard.keys()].sort()) {
          const [language, key] = JSON.parse(group) as [Language, string];
          const mine = byCard.get(group) as LearningProposal[];
          // A row lock cannot hold a card that does not exist yet: lock its unique key first.
          await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
            JSON.stringify([company, user, language, key]),
          ]);
          const stored = await loadCard(tx, language, key);
          const [next] = applyLearning(mine, { cards: stored ? [stored] : [], newId: newUuid });
          if (!next) continue;

          const values = [
            company,
            next.learning_event_id,
            next.meaning,
            next.learning_state,
            JSON.stringify(next.state_history),
            next.last_moment_at,
          ];
          if (stored)
            await tx.query(
              `UPDATE learning_events SET meaning = $3, learning_state = $4, state_history = $5,
                 last_moment_at = $6, updated_at = now()
               WHERE company_id = $1 AND id = $2`,
              values,
            );
          else
            await tx.query(
              `INSERT INTO learning_events (company_id, id, meaning, learning_state, state_history,
                 last_moment_at, user_id, language, expression, expression_key, first_signal)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
              [...values, user, language, next.expression, key, next.first_signal],
            );

          const known = new Set(stored?.moment_segments);
          for (const segment of next.moment_segments.filter((s) => !known.has(s))) {
            const hint = mine.find((p) => p.kind === "hint_shown" && p.segment_id === segment);
            if (hint?.kind !== "hint_shown") continue;
            await tx.query(
              `INSERT INTO word_moments (company_id, id, user_id, session_id, segment_id,
                 expression, expression_key, meaning, language, signal, heard, at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
              [
                company,
                newUuid(),
                user,
                session,
                segment,
                hint.expression,
                key,
                hint.meaning,
                language,
                hint.signal,
                (keepsHeard ? heard?.get(segment) : null) ?? null,
                hint.at,
              ],
            );
          }
          changed.push(next);
        }
        return changed;
      });
    },

    async cards(state) {
      const found = await run((tx) =>
        tx.query<CardRow>(
          `${CARDS} WHERE $1::text IS NULL OR e.learning_state = $1
            ORDER BY e.created_at DESC, e.id DESC`,
          [state ?? null],
        ),
      );
      return found.rows.map(toCard);
    },

    async moments(filter = {}) {
      const session = filter.session_id ? uuid(filter.session_id, "session_id") : null;
      const found = await run((tx) =>
        tx.query(
          `SELECT session_id, segment_id, expression, meaning, language, signal, heard, at
             FROM word_moments
            WHERE ($1::uuid IS NULL OR session_id = $1) AND ($2::timestamptz IS NULL OR at >= $2)
            ORDER BY at, id`,
          [session, filter.since ?? null],
        ),
      );
      return found.rows.map((row) => ({ ...row, at: iso(row.at) }) as WordMoment);
    },

    async saveReport(session_id, body, created_at) {
      const session = uuid(session_id, "session_id");
      return run(async (tx) => {
        // With 0 months of report retention none is kept (D-096).
        const months = await tx.query<{ months: number }>(
          "SELECT ignis_report_months($1) AS months",
          [company],
        );
        if (months.rows[0]?.months === 0) return { report_id: null, created: false };
        // With no sentence retention a report quotes nothing the person said (D-088).
        const kept = (await keptDays(tx)) > 0 ? body : withoutQuotes(body);
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO conversation_reports (company_id, id, user_id, session_id, body, created_at)
           VALUES ($1, $2, $3, $4, $5, coalesce($6, now()))
           ON CONFLICT (company_id, user_id, session_id) DO NOTHING RETURNING id`,
          [company, newUuid(), user, session, JSON.stringify(kept), created_at ?? null],
        );
        if (inserted.rows[0]) return { report_id: inserted.rows[0].id, created: true };
        const found = await tx.query<{ id: string }>(
          "SELECT id FROM conversation_reports WHERE session_id = $1",
          [session],
        );
        // None: the person deleted this session's data, and nothing was written (0018).
        return { report_id: found.rows[0]?.id ?? null, created: false };
      });
    },

    async reports() {
      const found = await run((tx) =>
        tx.query(
          `SELECT id, session_id, created_at FROM conversation_reports
            WHERE NOT ignis_report_expired(company_id, created_at) ORDER BY created_at DESC, id DESC`,
        ),
      );
      return found.rows.map((row) => ({
        report_id: row.id,
        session_id: row.session_id,
        created_at: iso(row.created_at),
      }));
    },

    async report(report_id) {
      const id = uuid(report_id, "report_id");
      const found = await run((tx) =>
        tx.query(
          `SELECT id, session_id, created_at, body FROM conversation_reports
            WHERE id = $1 AND NOT ignis_report_expired(company_id, created_at)`,
          [id],
        ),
      );
      const row = found.rows[0];
      if (!row) return null;
      return {
        report_id: row.id,
        session_id: row.session_id,
        created_at: iso(row.created_at),
        body: row.body,
      };
    },

    async recentMistakes(reports) {
      const found = await run((tx) =>
        tx.query<{ body: ReportBody }>(
          `SELECT body FROM conversation_reports
            WHERE NOT ignis_report_expired(company_id, created_at)
            ORDER BY created_at DESC, id DESC LIMIT $1`,
          [reports],
        ),
      );
      return found.rows.flatMap((row) => row.body.mistakes);
    },

    async saveScene(scene, created_at = new Date()) {
      const session = uuid(scene.session_id, "session_id");
      await run((tx) =>
        tx.query(
          `INSERT INTO practice_scenes (company_id, id, user_id, session_id, language,
             person_name, person_role, topic_id, targets, created_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (company_id, user_id, session_id) DO NOTHING`,
          [
            company,
            newUuid(),
            user,
            session,
            scene.language,
            scene.person_name,
            scene.person_role,
            scene.topic_id,
            JSON.stringify(scene.targets),
            created_at,
            new Date(created_at.getTime() + SCENE_DAYS * DAY_MS),
          ],
        ),
      );
    },

    async recentScenes() {
      const found = await run((tx) =>
        tx.query<SceneSummary>(
          `SELECT session_id, language, person_name, person_role, topic_id, targets
             FROM practice_scenes WHERE expires_at > now() ORDER BY created_at DESC, id DESC`,
        ),
      );
      return found.rows;
    },

    async saveFeedback(intervention_id, verdict) {
      const intervention = uuid(intervention_id, "intervention_id");
      const inserted = await run((tx) =>
        tx.query(
          `INSERT INTO feedback (company_id, id, user_id, intervention_id, verdict)
           SELECT $1, $2, $3, i.id, $5 FROM interventions i
            WHERE i.id = $4 AND i.expires_at > now()`,
          [company, newUuid(), user, intervention, verdict],
        ),
      );
      return inserted.rowCount === 1;
    },
  };
}
