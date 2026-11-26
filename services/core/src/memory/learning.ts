// Learning states (AGENTS.md 7.4, F10). Pure: no I/O, no clock (every time comes with the input),
// ids injected. No score and no "mastered" state.
//
// Provisional readings, where the spec does not settle a case:
// - A state never goes down. A hint on a card past DISCOVERED adds a moment and keeps the state.
// - `moments` counts shown hints and answers only; using a word adds none.
// - Only a segment of the user's own microphone creates a card, so a `not_understood` hint, whose
//   segment is the colleague's question, saves nothing.
// - "Next three sentences" are the user's own, after the hinted sentence (which is not one).
// - "Said" means the same words, in a sentence of the card's language; no inflections.
// - A hint without a meaning saves "" until a later one brings it.
import type { Language, LearningEvent, LearningState } from "@ignis/contracts";
import { words } from "../intelligence/text.ts";
import type { Intervention } from "../intelligence/types.ts";
import type {
  LearningContext,
  LearningProposal,
  OwnUseContext,
  Utterance,
  WordCard,
} from "./types.ts";

const ASSISTED_SENTENCES = 3;
const ASSISTED_MS = 3 * 60_000;
const COLLEAGUE_LOOKBACK = 2;

const RANK: Record<LearningState, number> = {
  DISCOVERED: 0,
  ASSISTED: 1,
  REINFORCED: 2,
  USED_INDEPENDENTLY: 3,
};
const STATE_OF = {
  used_with_help: "ASSISTED",
  recalled_in_practice: "REINFORCED",
  used_on_your_own: "USED_INDEPENDENTLY",
} as const;

const normal = (expression: string): string => words(expression).join(" ");

/** Whether the words of `expression` are in `text`, in order and whole. */
function contains(text: string, expression: string): boolean {
  const wanted = normal(expression);
  return wanted !== "" && ` ${normal(text)} `.includes(` ${wanted} `);
}

const says = (said: Utterance, card: { language: Language; expression: string }): boolean =>
  said.language === card.language && contains(said.text, card.expression);

/** The person's own voice: the only sentences that create, advance or count (8.5). */
const isOwn = (said: Utterance, user_id: string): boolean =>
  said.source !== "system" && said.user_id === user_id;

/** Each segment once, in the order the sentences ended. */
function inOrder(said: readonly Utterance[]): Utterance[] {
  const once = new Map(said.map((u) => [u.segment_id, u]));
  return [...once.values()].sort((a, b) => a.ended_at - b.ended_at);
}

/**
 * DISCOVERED and ASSISTED of one meeting. `said` holds its finished sentences so far,
 * `interventions` its records, shown or dropped. Calling it again with more of either repeats
 * earlier proposals, which `applyLearning` ignores.
 */
export function meetingProposals(
  interventions: readonly Intervention[],
  said: readonly Utterance[],
  user_id: string,
): LearningProposal[] {
  const own = inOrder(said).filter((u) => isOwn(u, user_id));
  return interventions.flatMap((hint): LearningProposal[] => {
    const { kind, shown, target_user_id, signal, expression, segment_id, card } = hint;
    // Not a "suggestion" record, which repeats its hint's fields, nor listener help (7.6).
    if (kind !== "word_hint" && kind !== "asked_answer") return [];
    if (!shown || target_user_id !== user_id || !signal || !expression || !card) return [];
    const at = own.findIndex((u) => u.segment_id === segment_id);
    if (at < 0) return [];
    const base = { user_id, language: card.language, expression };
    const proposals: LearningProposal[] = [
      {
        ...base,
        kind: "hint_shown",
        segment_id,
        signal,
        meaning: hint.meaning,
        at: hint.created_at,
      },
    ];
    const shownAt = Date.parse(hint.created_at);
    const used = own
      .slice(at + 1, at + 1 + ASSISTED_SENTENCES)
      .find((u) => u.ended_at > shownAt && u.ended_at - shownAt <= ASSISTED_MS && says(u, base));
    if (used)
      proposals.push({
        ...base,
        kind: "used_with_help",
        segment_id: used.segment_id,
        at: new Date(used.ended_at).toISOString(),
      });
    return proposals;
  });
}

const useOf = (
  kind: "recalled_in_practice" | "used_on_your_own",
  card: LearningEvent,
  used: Utterance,
): LearningProposal => ({
  kind,
  user_id: card.user_id,
  segment_id: used.segment_id,
  language: card.language,
  expression: card.expression,
  at: new Date(used.ended_at).toISOString(),
});

/** REINFORCED: in practice, the person says one of the session's target words (7.5). */
export function recalledInPractice(
  said: readonly Utterance[],
  targets: readonly LearningEvent[],
  user_id: string,
): LearningProposal[] {
  const own = inOrder(said).filter((u) => isOwn(u, user_id));
  return targets.flatMap((card) => {
    if (card.user_id !== user_id) return [];
    const used = own.find((u) => says(u, card));
    return used ? [useOf("recalled_in_practice", card, used)] : [];
  });
}

/**
 * Every expression that was on a screen, for `usedOnYourOwn`. Pass the interventions of the
 * whole meeting, everyone's: "shown to nobody" (7.4).
 */
export function shownExpressions(interventions: readonly Intervention[]): Set<string> {
  return new Set(
    interventions
      .filter((i) => i.shown)
      .flatMap((i) => [i.expression, ...(i.card?.candidates ?? []).map((c) => c.expression)])
      .filter((expression) => expression !== null),
  );
}

/**
 * USED_INDEPENDENTLY, decided at stop of a meeting (not of practice). `said` is every sentence
 * of the meeting, colleagues' included; `shown` every expression shown during it.
 */
export function usedOnYourOwn(
  said: readonly Utterance[],
  shown: ReadonlySet<string>,
  sessionStart: Date,
  ctx: OwnUseContext,
): LearningProposal[] {
  const all = inOrder(said);
  const start = sessionStart.getTime();
  return ctx.cards.flatMap((card) => {
    const saved = card.state_history[0];
    if (card.user_id !== ctx.user_id || !saved || Date.parse(saved.at) >= start) return [];
    if (card.learning_state === "USED_INDEPENDENTLY") return [];
    if ([...shown].some((expression) => contains(expression, card.expression))) return [];
    const used = all.find(
      (u, i) =>
        isOwn(u, ctx.user_id) &&
        u.ended_at >= start &&
        says(u, card) &&
        // Not an echo of a colleague. Any language: the word is what was repeated.
        !all
          .slice(Math.max(0, i - COLLEAGUE_LOOKBACK), i)
          .some((p) => !isOwn(p, ctx.user_id) && contains(p.text, card.expression)),
    );
    return used ? [useOf("used_on_your_own", card, used)] : [];
  });
}

const keyOf = (c: { user_id: string; language: Language; expression: string }): string =>
  JSON.stringify([c.user_id, c.language, normal(c.expression)]);

const later = (a: string, b: string): string => (Date.parse(b) > Date.parse(a) ? b : a);

function hinted(
  card: WordCard | undefined,
  p: Extract<LearningProposal, { kind: "hint_shown" }>,
  ctx: LearningContext,
): WordCard | null {
  if (!card) {
    return {
      learning_event_id: ctx.newId("le"),
      user_id: p.user_id,
      language: p.language,
      expression: p.expression,
      meaning: p.meaning ?? "",
      first_signal: p.signal,
      learning_state: "DISCOVERED",
      state_history: [{ learning_state: "DISCOVERED", at: p.at }],
      moments: 1,
      moment_segments: [p.segment_id],
      last_moment_at: p.at,
    };
  }
  if (card.moment_segments.includes(p.segment_id)) return null;
  return {
    ...card,
    meaning: card.meaning || (p.meaning ?? ""),
    moments: card.moments + 1,
    moment_segments: [...card.moment_segments, p.segment_id],
    last_moment_at: later(card.last_moment_at, p.at),
  };
}

function advanced(card: WordCard | undefined, state: LearningState, at: string): WordCard | null {
  if (!card || RANK[state] <= RANK[card.learning_state]) return null;
  return {
    ...card,
    learning_state: state,
    state_history: [...card.state_history, { learning_state: state, at }],
  };
}

/**
 * Applies proposals to the cards, oldest first, and returns only the cards that were created or
 * changed. The same proposals again change nothing. A use of a word with no card is ignored, so
 * a hint must be applied no later than the use of its word. Changes nothing it is given.
 */
export function applyLearning(
  events: readonly LearningProposal[],
  ctx: LearningContext,
): WordCard[] {
  const cards = new Map(ctx.cards.map((card) => [keyOf(card), card]));
  const changed = new Map<string, WordCard>();
  for (const p of [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (normal(p.expression) === "") continue;
    const key = keyOf(p);
    const card = cards.get(key);
    const next =
      p.kind === "hint_shown" ? hinted(card, p, ctx) : advanced(card, STATE_OF[p.kind], p.at);
    if (!next) continue;
    cards.set(key, next);
    changed.set(key, next);
  }
  return [...changed.values()];
}

/** The contract's shape (13.4), for `learning_event.updated` and the API. */
export function toLearningEvent(card: WordCard): LearningEvent {
  const { moment_segments: _, last_moment_at: __, ...event } = card;
  return event;
}
