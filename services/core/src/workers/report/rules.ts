// The report rules of AGENTS.md 7.7 over what a model answered. Pure: no I/O.
import type { Language, ReportBody, ReportMistake, ReportWordNeeded } from "@ignis/contracts";
import type { ReportOwnSentence, ReportRequest } from "../../models/types.ts";

/**
 * Machine-transcript guard: a correction that touches a word the recogniser gave less than this
 * confidence (or none) is dropped. [A] Provisional: tune per recogniser on real transcripts.
 */
export const MIN_WORD_CONFIDENCE = 0.7;
export const MIN_SENTENCES = 3;
const WENT_WELL = 2;

// Hesitation sounds, per language ("um" is a word in Portuguese). Adding or removing one is not
// a mistake.
const FILLERS: Record<Language, ReadonlySet<string>> = {
  en: new Set(["um", "umm", "uh", "uhm", "erm", "er", "hmm", "mm", "ah", "eh"]),
  "pt-BR": new Set(["hum", "hmm", "ahn", "hã", "ah", "eh"]),
  "es-419": new Set(["eh", "em", "ehm", "hmm", "mm", "ah"]),
};

/** Words only: case, punctuation and apostrophes are not heard in speech. */
const tokens = (text: string): string[] =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

const spoken = (text: string, language: Language) =>
  tokens(text).filter((token) => !FILLERS[language].has(token));

/** Pairs of positions of a longest common subsequence, in order. */
function common(a: readonly string[], b: readonly string[]): [number, number][] {
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  const at = (i: number, j: number) => table[i]?.[j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      (table[i] as number[])[j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return pairs;
}

/**
 * The positions in `said` that a correction touches: the words it replaces or removes and, where
 * it only inserts, the words on either side.
 */
function touched(said: readonly string[], better: readonly string[]): number[] {
  const found: number[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...common(said, better), [said.length, better.length] as const]) {
    if (x > i) for (let k = i; k < x; k++) found.push(k);
    else if (y > j) found.push(...[x - 1, x].filter((k) => k >= 0 && k < said.length));
    i = x + 1;
    j = y + 1;
  }
  return found;
}

/** The recogniser's confidence for each token of the text; 0 where no word of it matches. */
function confidences(sentence: ReportOwnSentence, said: readonly string[]): number[] {
  const heard = sentence.words.flatMap(({ text, confidence }) =>
    tokens(text).map((token) => ({ token, confidence })),
  );
  const result = new Array<number>(said.length).fill(0);
  const words = heard.map((word) => word.token);
  for (const [i, j] of common(said, words)) result[i] = heard[j]?.confidence ?? 0;
  return result;
}

/** The correction changes something, and only words the recogniser was sure of. */
function trusted(sentence: ReportOwnSentence, better: string): boolean {
  const said = spoken(sentence.text, sentence.language);
  const fixed = spoken(better, sentence.language);
  // Equal also when only spacing or hyphens changed.
  if (said.join("") === fixed.join("")) return false;
  const confidence = confidences(sentence, said);
  return touched(said, fixed).every((i) => (confidence[i] ?? 0) >= MIN_WORD_CONFIDENCE);
}

const line = (text: string) => text.replace(/\s+/g, " ").trim();

function wordsNeeded(words: readonly ReportWordNeeded[]): ReportWordNeeded[] {
  const merged = new Map<string, ReportWordNeeded>();
  for (const { expression, meaning, times } of words) {
    const key = expression.toLowerCase();
    const before = merged.get(key);
    if (before) before.times += times;
    else merged.set(key, { expression, meaning, times });
  }
  return [...merged.values()];
}

/**
 * Three sentences or more, and at least one in the language being learned: with none there is
 * nothing to look at, and "no mistakes" would stand for "nobody looked".
 */
export function longEnough({ sentences, learning_language }: ReportRequest): boolean {
  const said = sentences.filter((sentence) => tokens(sentence.text).length);
  return said.length >= MIN_SENTENCES && said.some((s) => s.language === learning_language);
}

/**
 * Null means no report: the model did not answer, or the person said too little. A report with no
 * mistakes is only ever made from an answer.
 */
export function applyReportRules(
  request: ReportRequest,
  answer: ReportBody | null,
): ReportBody | null {
  if (!answer || !longEnough(request)) return null;
  const own = new Map(request.sentences.map((sentence) => [sentence.segment_id, sentence]));
  const candidates = new Map<string, ReportBody["my_sentences"][number]>();
  for (const { segment_id, text, better, topic } of answer.my_sentences) {
    const sentence = own.get(segment_id);
    if (!sentence || sentence.text !== text || sentence.language !== request.learning_language)
      continue;
    if (candidates.has(segment_id) || !trusted(sentence, better)) continue;
    candidates.set(segment_id, { segment_id, text, better: line(better), topic });
  }

  // Mistakes of a kept correction only, grouped by kind and topic with the first as the example.
  const correction = (said: string, better: string) => JSON.stringify([said, line(better)]);
  const kept = new Set([...candidates.values()].map((s) => correction(s.text, s.better)));
  const groups = new Map<string, ReportMistake>();
  const explained = new Map<string, ReportMistake["topic"]>();
  for (const { kind, topic, said, better, why, count } of answer.mistakes) {
    const of = correction(said, better);
    if (!kept.has(of) || !line(why)) continue;
    if (!explained.has(of)) explained.set(of, topic);
    const key = `${kind} ${topic}`;
    const group = groups.get(key);
    if (group) group.count += count;
    else groups.set(key, { kind, topic, said, better: line(better), why: line(why), count });
  }

  // A sentence is shown only with a line of why.
  const my_sentences = [...candidates.values()].flatMap((sentence) => {
    const topic = explained.get(correction(sentence.text, sentence.better));
    return topic ? [{ ...sentence, topic }] : [];
  });
  const mistakes = [...groups.values()];
  // When every mistake the model found was dropped, its advice is likely about one of them.
  const unfounded = answer.mistakes.length > 0 && mistakes.length === 0;
  return {
    my_sentences,
    mistakes,
    words_needed: wordsNeeded(request.words_needed),
    went_well: answer.went_well.map(line).filter(Boolean).slice(0, WENT_WELL),
    focus_next: unfounded ? "" : line(answer.focus_next),
  };
}
