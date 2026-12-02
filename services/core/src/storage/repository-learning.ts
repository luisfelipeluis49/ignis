// Learning cards, word moments, conversation reports, practice scenes, and feedback queries.
import type { Language, LearningState, ReportBody, Signal } from "@ignis/contracts";
import { words } from "../intelligence/text.ts";
import { applyLearning } from "../memory/index.ts";
import { withoutQuotes } from "../memory/quotes.ts";
import type { LearningProposal, WordCard } from "../memory/types.ts";
import { newUuid, type Tx, uuid } from "./db.ts";
import {
  DAY_MS,
  iso,
  type RepoScope,
  type Repository,
  SCENE_DAYS,
  type WordMoment,
} from "./repository-types.ts";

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

type LearningMethods = Pick<
  Repository,
  | "applyLearning"
  | "cards"
  | "moments"
  | "saveReport"
  | "reports"
  | "report"
  | "recentMistakes"
  | "saveScene"
  | "recentScenes"
  | "saveFeedback"
>;

/** Builds the learning-card, report, scene, and feedback methods of `Repository`. */
export function learningRepository(ctx: RepoScope): LearningMethods {
  const { company, user, run, own, keptDays } = ctx;

  async function loadCard(tx: Tx, language: Language, key: string): Promise<WordCard | null> {
    const found = await tx.query<CardRow>(
      `${CARDS} WHERE e.language = $1 AND e.expression_key = $2 FOR UPDATE OF e`,
      [language, key],
    );
    return found.rows[0] ? toCard(found.rows[0]) : null;
  }

  return {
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
        tx.query<{
          session_id: string;
          language: Language;
          person_name: string;
          person_role: string;
          topic_id: string;
          targets: string[];
        }>(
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
