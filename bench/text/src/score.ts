// Counting. A case holds at most one card, expected or shown.
//
// A shown card is right when a card is expected and its signal, targets, language and expression
// all match. A wrong card where one was expected counts twice: a false positive of the shown
// signal and a miss of the expected one. `kind`, `tier`, `said`, the gate action, the dropped
// reason and the suggestion are checked by `mismatches` only.
import type { Case, ExpectedCard } from "./cases.ts";
import type { Replayed } from "./replay.ts";

export interface Shown {
  signal: string | null;
  targets: string[];
  language: string | null;
  expression: string | null;
  candidates?: { expression: string }[] | null;
}

export interface Pair {
  category: string;
  expected: ExpectedCard | null;
  shown: Shown | null;
}

export interface Tally {
  tp: number;
  fp: number;
  fn: number;
}

const word = (expected: ExpectedCard, shown: Shown): boolean => {
  const any = new Set(expected.expression_any.map((e) => e.toLowerCase()));
  if (shown.expression !== null) return any.has(shown.expression.toLowerCase());
  return shown.candidates?.some((c) => any.has(c.expression.toLowerCase())) ?? false;
};

const person = (expected: ExpectedCard, shown: Shown): boolean =>
  expected.targets.join() === shown.targets.join();

export const right = (expected: ExpectedCard, shown: Shown): boolean =>
  word(expected, shown) &&
  person(expected, shown) &&
  expected.signal.includes(shown.signal ?? "") &&
  expected.language === shown.language;

/** The signal a miss belongs to: some labels accept two. */
function missed(category: string, expected: ExpectedCard, shown: Shown | null): string {
  if (shown?.signal && expected.signal.includes(shown.signal)) return shown.signal;
  return expected.signal.includes(category) ? category : (expected.signal[0] as string);
}

export function bySignal(pairs: Pair[]): Map<string, Tally> {
  const tallies = new Map<string, Tally>();
  const at = (signal: string): Tally => {
    const tally = tallies.get(signal) ?? { tp: 0, fp: 0, fn: 0 };
    tallies.set(signal, tally);
    return tally;
  };
  for (const { category, expected, shown } of pairs) {
    if (expected && shown && right(expected, shown)) {
      at(shown.signal as string).tp++;
      continue;
    }
    if (shown) at(shown.signal ?? "none").fp++;
    if (expected) at(missed(category, expected, shown)).fn++;
  }
  return tallies;
}

export function total(tallies: Map<string, Tally>): Tally {
  const sum = { tp: 0, fp: 0, fn: 0 };
  for (const { tp, fp, fn } of tallies.values()) {
    sum.tp += tp;
    sum.fp += fp;
    sum.fn += fn;
  }
  return sum;
}

export const precision = ({ tp, fp }: Tally): number | null => (tp + fp ? tp / (tp + fp) : null);
export const recall = ({ tp, fn }: Tally): number | null => (tp + fn ? tp / (tp + fn) : null);

/**
 * What a plain prompt can be compared on: it names no signal. With `anyone`, the right word
 * counts whoever it was meant for.
 */
export function lenient(pairs: Pair[], anyone: boolean): Tally {
  const sum = { tp: 0, fp: 0, fn: 0 };
  for (const { expected, shown } of pairs) {
    const hit =
      expected !== null &&
      shown !== null &&
      word(expected, shown) &&
      (anyone || person(expected, shown));
    if (hit) sum.tp++;
    else {
      if (shown) sum.fp++;
      if (expected) sum.fn++;
    }
  }
  return sum;
}

/** Cards shown where the label says stay silent. */
export function onSilent(pairs: Pair[]): { cards: number; of: number } {
  const silent = pairs.filter((p) => p.expected === null);
  return { cards: silent.filter((p) => p.shown).length, of: silent.length };
}

/**
 * False interventions per simulated meeting-hour: cards shown in the ordinary talk (nobody needs
 * help in it) divided by the time from its first sentence to its last, in hours.
 */
export function perMeetingHour(cards: number, atMs: number[]): number {
  const span = (atMs.at(-1) ?? 0) - (atMs[0] ?? 0);
  if (!(span > 0)) throw new Error("the talk has no duration");
  return (cards * 3_600_000) / span;
}

export const pairOf = (row: Case, replayed: Replayed): Pair => ({
  category: row.category,
  expected: row.expect.card,
  shown: replayed.card,
});

/** Everything the label says that the run did not do, as short codes with no text. */
export function mismatches(row: Case, replayed: Replayed, suggestion: string | null): string[] {
  const bad: string[] = [];
  const { expect } = row;
  const { card, gate, dropped } = replayed;
  if (!expect.gate.includes(gate)) bad.push(`gate ${gate}`);
  const want = expect.card;
  if (!want) {
    if (card) bad.push(`unwanted card (${card.signal})`);
  } else if (!card) bad.push(`no card (${dropped ?? "nothing proposed"})`);
  else {
    if (!want.kind.includes(card.kind)) bad.push("wrong kind");
    if (!want.signal.includes(card.signal)) bad.push(`wrong signal (${card.signal})`);
    if (!want.tier.includes(card.tier)) bad.push("wrong tier");
    if (!person(want, card)) bad.push("wrong target");
    if (want.language !== card.language) bad.push("wrong language");
    if (!word(want, card)) bad.push("wrong expression");
    if (want.said && card.said !== want.said) bad.push("wrong said");
  }
  // A gate that DROPs proposes nothing, so there is no reason to record.
  if (expect.dropped_reason && gate !== "DROP" && dropped !== expect.dropped_reason)
    bad.push(`dropped reason ${dropped ?? "none"}`);
  if (row.category === "suggestion" && suggestion !== expect.suggestion)
    bad.push("wrong suggestion");
  return bad;
}
