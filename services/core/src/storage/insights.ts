// The team view (F14, D-074): counts of at least three people, never who. The database counts each
// ISO week once and keeps only what three people of that week stand behind (migration 0016); this
// only adds those weeks up. So every answer, for any period, is made of the same weekly cells:
//   times, meetings, learning states: sums of weeks;
//   people, active seats: the largest week, never a union, which would show who is new in one.
// An answer covers the whole weeks that fit in `days`, ending with the last counted one.
import type { CompanyInsights, LearningStateCounts } from "@ignis/contracts";
import { type Db, type Scope, StorageError, uuid } from "./db.ts";

export const MIN_PEOPLE = 3;
/** Of each list. */
const LISTED = 50;
const DAY_MS = 86_400_000;

type Needed = CompanyInsights["needed_expressions"][number];
type Mistake = CompanyInsights["mistakes"][number];
type Explained = CompanyInsights["terms_explained"][number];

/** What the database kept of a week; empty under three active people. */
interface Figures {
  active_seats?: number;
  meetings: number;
  needed_expressions: Needed[];
  mistakes: Mistake[];
  terms_explained: Explained[];
  learning_states: Partial<LearningStateCounts>;
}

export interface InsightsRepository {
  /** Admin ("forbidden"). `days` is 7 to 90. */
  read(days: number): Promise<CompanyInsights>;
}

/** "2026-W47" for the Monday it starts on. */
export function isoWeek(monday: Date): string {
  const thursday = new Date(monday.getTime() + 3 * DAY_MS);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY_MS)) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** Items of the same key, across weeks: the largest `people`, the summed `times`. */
function across<T extends { people: number; times: number }>(
  weeks: T[][],
  key: (item: T) => string,
): T[] {
  const found = new Map<string, T>();
  for (const item of weeks.flat()) {
    const before = found.get(key(item));
    if (!before) {
      found.set(key(item), item);
      continue;
    }
    // Later weeks win the wording; an empty meaning does not replace one.
    const worded = Object.entries(item).filter(([, value]) => (value as unknown) !== "");
    found.set(key(item), {
      ...before,
      ...Object.fromEntries(worded),
      people: Math.max(item.people, before.people),
      times: item.times + before.times,
    });
  }
  return [...found]
    .sort(
      ([a, x], [b, y]) => y.people - x.people || y.times - x.times || (a < b ? -1 : a > b ? 1 : 0),
    )
    .slice(0, LISTED)
    .map(([, item]) => item);
}

export function summarise(
  from: Date,
  to: Date,
  rows: { week_start: Date; figures: Partial<Figures> }[],
): CompanyInsights {
  const counted = rows.filter((row) => row.figures.active_seats !== undefined) as {
    week_start: Date;
    figures: Figures & { active_seats: number };
  }[];
  const weeks = counted.map((row) => row.figures);
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const state = (name: keyof LearningStateCounts) =>
    sum(weeks.map((week) => week.learning_states[name] ?? 0));
  const states: LearningStateCounts = {
    DISCOVERED: state("DISCOVERED"),
    ASSISTED: state("ASSISTED"),
    REINFORCED: state("REINFORCED"),
    USED_INDEPENDENTLY: state("USED_INDEPENDENTLY"),
  };
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    min_people: MIN_PEOPLE,
    suppressed: weeks.length === 0,
    active_seats: Math.max(0, ...weeks.map((week) => week.active_seats)),
    meetings: sum(weeks.map((week) => week.meetings)),
    needed_expressions: across(
      weeks.map((week) => week.needed_expressions),
      (item) => `${item.language} ${item.expression}`,
    ),
    mistakes: across(
      weeks.map((week) => week.mistakes),
      (item) => `${item.kind} ${item.topic}`,
    ),
    terms_explained: across(
      weeks.map((week) => week.terms_explained),
      (item) => item.expression,
    ),
    // A zero would stand for "under three": with any state missing, none is given.
    learning_states: Object.values(states).every((count) => count > 0) ? states : null,
    weekly: counted.map((row) => ({
      week: isoWeek(row.week_start),
      meetings: row.figures.meetings,
      active_seats: row.figures.active_seats,
    })),
  };
}

export function insightsRepository(db: Db, scope: Scope): InsightsRepository {
  const company = uuid(scope.company_id, "company_id");
  const user = uuid(scope.user_id, "user_id");
  return {
    read: (days) =>
      db.scoped({ company_id: company, user_id: user }, async (tx) => {
        const admin = await tx.query("SELECT ignis_is_admin() AS admin");
        if (admin.rows[0]?.admin !== true) throw new StorageError("forbidden", "admins only");
        await tx.query("SELECT ignis_freeze_insights($1)", [company]);
        // The end of the last week the function above counts, by the database's clock.
        const end = await tx.query<{ until: string }>(
          `SELECT date_trunc('week', (now() - interval '1 day') AT TIME ZONE 'UTC')::date::text
             AS until`,
        );
        const to = new Date(`${end.rows[0]?.until}T00:00:00Z`);
        const from = new Date(to.getTime() - Math.floor(days / 7) * 7 * DAY_MS);
        const found = await tx.query<{ week: string; figures: Partial<Figures> }>(
          `SELECT week_start::text AS week, figures FROM insight_weeks
            WHERE week_start >= $1::date AND week_start < $2::date ORDER BY week_start`,
          [from.toISOString().slice(0, 10), to.toISOString().slice(0, 10)],
        );
        return summarise(
          from,
          to,
          found.rows.map((row) => ({
            week_start: new Date(`${row.week}T00:00:00Z`),
            figures: row.figures,
          })),
        );
      }),
  };
}
