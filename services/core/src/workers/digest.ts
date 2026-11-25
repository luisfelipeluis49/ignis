// The weekly digest (AGENTS.md 6.4 F12; D-012, D-031): computed when asked, for one ISO week in
// UTC, from the person's own records. Pure. No scores.
import type { Digest, Language, LearningState, ReportWordNeeded } from "@ignis/contracts";
import { words } from "../intelligence/text.ts";
import type { WordCard } from "../memory/types.ts";
import type { ReportSummary, WordMoment } from "../storage/repository.ts";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** The Monday of the week that holds `at`, 00:00 UTC. */
const monday = (at: number): number => {
  const day = Math.floor(at / DAY_MS);
  // Day 0 was a Thursday.
  return (day - ((day + 3) % 7)) * DAY_MS;
};

/** "2026-W47". An ISO week belongs to the year of its Thursday. */
export function isoWeek(at: Date): string {
  const thursday = monday(at.getTime()) + 3 * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(year, 0, 1)) / WEEK_MS) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** From Monday 00:00 UTC to the next; null when there is no such week. */
export function weekRange(week: string): { start: number; end: number } | null {
  const [, year, number] = /^(\d{4})-W(\d{2})$/.exec(week) ?? [];
  if (!year || !number) return null;
  // The 4th of January is always in week 1.
  const start = monday(Date.UTC(Number(year), 0, 4)) + (Number(number) - 1) * WEEK_MS;
  return isoWeek(new Date(start)) === week ? { start, end: start + WEEK_MS } : null;
}

type Said = (expression: string) => string;

// One encouragement, in the person's own language (7.10: data keyed by language).
const ENCOURAGEMENT: Record<
  Language,
  { own: Said; practice: Said; helped: Said; found: Said; met: string; quiet: string }
> = {
  "pt-BR": {
    own: (e) => `Você usou "${e}" por conta própria esta semana.`,
    practice: (e) => `Você se lembrou de "${e}" na prática esta semana.`,
    helped: (e) => `Você usou "${e}" com ajuda esta semana.`,
    found: (e) => `"${e}" entrou nas suas palavras esta semana. Tente usar na próxima reunião.`,
    met: "Você se comunicou em reuniões em inglês esta semana. Continue assim.",
    quiet: "Quando quiser, o Ignis está pronto para a sua próxima reunião.",
  },
  en: {
    own: (e) => `You used "${e}" on your own this week.`,
    practice: (e) => `You recalled "${e}" in practice this week.`,
    helped: (e) => `You used "${e}" with help this week.`,
    found: (e) => `"${e}" joined your words this week. Try it in your next meeting.`,
    met: "You took part in meetings this week. Keep going.",
    quiet: "Ignis is ready for your next meeting whenever you are.",
  },
  "es-419": {
    own: (e) => `Usaste "${e}" por tu cuenta esta semana.`,
    practice: (e) => `Recordaste "${e}" en la práctica esta semana.`,
    helped: (e) => `Usaste "${e}" con ayuda esta semana.`,
    found: (e) => `"${e}" se sumó a tus palabras esta semana. Pruébala en tu próxima reunión.`,
    met: "Participaste en reuniones esta semana. Sigue así.",
    quiet: "Ignis está listo para tu próxima reunión cuando quieras.",
  },
};

export function digest(input: {
  week: string;
  range: { start: number; end: number };
  cards: readonly WordCard[];
  moments: readonly WordMoment[];
  reports: readonly ReportSummary[];
  native_language: Language;
}): Digest {
  const { start, end } = input.range;
  const within = (at: string) => Date.parse(at) >= start && Date.parse(at) < end;
  const moments = input.moments.filter((m) => within(m.at));
  // Provisional until sessions are stored (M6): the meetings that left a word or a report.
  const meetings = new Set([
    ...moments.map((m) => m.session_id),
    ...input.reports.filter((r) => within(r.created_at)).map((r) => r.session_id),
  ]).size;

  const needed = new Map<string, ReportWordNeeded>();
  for (const { language, expression, meaning } of moments) {
    const key = JSON.stringify([language, words(expression)]);
    const entry = needed.get(key) ?? { expression, meaning: "", times: 0 };
    entry.meaning ||= meaning ?? "";
    entry.times++;
    needed.set(key, entry);
  }

  const moved: Digest["moved"] = input.cards.flatMap((card) => {
    const to = card.state_history.findLast((h) => within(h.at))?.learning_state;
    if (!to) return [];
    const from =
      card.state_history.findLast((h) => Date.parse(h.at) < start)?.learning_state ?? null;
    return [{ expression: card.expression, language: card.language, from, to }];
  });

  const text = ENCOURAGEMENT[input.native_language];
  const best = (
    [
      ["USED_INDEPENDENTLY", text.own],
      ["REINFORCED", text.practice],
      ["ASSISTED", text.helped],
      ["DISCOVERED", text.found],
    ] satisfies [LearningState, Said][]
  ).flatMap(([state, say]) => {
    const move = moved.find((m) => m.to === state);
    return move ? [say(move.expression)] : [];
  });

  return {
    week: input.week,
    meetings,
    words_needed: [...needed.values()].sort((a, b) => b.times - a.times),
    moved,
    encouragement: best[0] ?? (meetings ? text.met : text.quiet),
  };
}
