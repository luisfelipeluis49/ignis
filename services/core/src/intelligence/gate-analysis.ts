// Tokenisation, word-timing alignment, and language-ownership analysis for Tier 1 (AGENTS.md 7.2).
import type { Language, Signal } from "@ignis/contracts";
import { type Compiled, compile, type Phrase } from "./compile.ts";
import type { Match } from "./matcher.ts";
import { type Token, tokenise, words } from "./text.ts";
import type {
  CardDraft,
  ContextPack,
  EscalationReason,
  GateResult,
  Participant,
  TranscriptUpdate,
} from "./types.ts";

/** On a partial, silence after the last word long enough to call it finished. */
export const SETTLED_MS = 500;

export interface Analysis {
  update: TranscriptUpdate;
  language: Language;
  pack: ContextPack;
  compiled: Compiled;
  tokens: Token[];
  norms: string[];
  matches: Match<Phrase>[];
  /** The recogniser's language tag per token, where it gave one. */
  tags: (Language | undefined)[];
  /** Word-level confidence per token, where the recogniser gave one. */
  confidences: (number | undefined)[];
  /** The longest silence before each token. */
  gaps: number[];
}

/**
 * Verifies the sentence's spoken language using unambiguous function words, overriding an ASR
 * sentence tag flipped by a code-switched word (e.g. "Can you send me the planilha?" tagged pt).
 */
export function spokenLanguage(text: string, reported: Language, pack: ContextPack): Language {
  const { function_words } = compile(pack);
  const counts = new Map<Language, number>();
  for (const word of words(text)) {
    for (const [language, set] of function_words) {
      if (set.has(word)) counts.set(language, (counts.get(language) ?? 0) + 1);
    }
  }
  const reportedCount = counts.get(reported) ?? 0;
  let best = reported;
  let bestCount = reportedCount;
  for (const [language, count] of counts) {
    if (count > bestCount) {
      best = language;
      bestCount = count;
    }
  }
  if (best !== reported && bestCount >= 2 && bestCount > reportedCount * 2) return best;
  return reported;
}

/** True when `a` and `b` are within Levenshtein edit distance 1 (used for compound prefixes). */
export function editDistance1(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Aligns ASR word timings, tags, confidences, and glossary/lexicon matches onto tokens. */
export function analyse(update: TranscriptUpdate, pack: ContextPack): Analysis {
  const compiled = compile(pack);
  const language = spokenLanguage(update.text, update.language, pack);
  const tokens = tokenise(update.text);
  const norms = tokens.map((token) => token.norm);
  const tags: (Language | undefined)[] = [];
  const confidences: (number | undefined)[] = [];
  const gaps: number[] = [];
  let at = 0;
  let previousEnd: number | null = null;
  for (const word of update.words) {
    const norm = words(word.text).join(" ");
    const found = norms.indexOf(norm, at);
    // The recogniser may split words differently from the text: look only nearby.
    if (found >= 0 && found - at <= 3) {
      tags[found] = word.language;
      confidences[found] = word.confidence;
      if (previousEnd !== null) gaps[found] = word.startMs - previousEnd;
      at = found + 1;
    }
    previousEnd = word.endMs;
  }
  const matches = compiled.automaton.search(norms);
  return { update, language, pack, compiled, tokens, norms, matches, tags, confidences, gaps };
}

/** Looks up the participant record for `user_id` in the session context pack. */
export const participant = (pack: ContextPack, user_id: string | null): Participant | undefined =>
  pack.participants.find((p) => p.user_id === user_id);

/** The native languages of the people whose stumble this sentence could be (7.3). */
export function ownLanguages({ language: spoken, update, pack }: Analysis): Language[] {
  const speaker = participant(pack, update.user_id);
  if (speaker?.learning_language === spoken) return [speaker.native_language];
  if (update.source === "mic" && update.user_id !== null) return [];
  const learners = pack.participants.filter((p) => p.learning_language === spoken);
  // With nobody learning, still detect it: `decide()` records it as having no owner.
  const natives = learners.length
    ? learners.map((p) => p.native_language)
    : pack.languages.filter((language) => language !== spoken);
  return [...new Set(natives)].filter((language) => language !== spoken);
}

/** Whether a word is plainly in a language other than the one being spoken. */
export function isForeign(analysis: Analysis, i: number): boolean {
  const { compiled, norms, language: spoken, tags } = analysis;
  const norm = norms[i];
  if (norm === undefined) return false;
  // Unambiguous function words and homographs of the spoken language are never foreign,
  // even when ASR stamps a wrong sentence-level language tag onto them.
  if (compiled.function_words.get(spoken)?.has(norm) || compiled.homographs.get(spoken)?.has(norm))
    return false;
  const tag = tags[i];
  if (tag && tag !== spoken) return true;
  if (compiled.vocabulary.get(spoken)?.has(norm)) return false;
  return [...compiled.vocabulary].some(
    ([language, vocabulary]) => language !== spoken && vocabulary.has(norm),
  );
}

/** Whether the words next to [start, end) continue it in the other language. */
export function inForeignRun(analysis: Analysis, start: number, end: number): boolean {
  const { tokens } = analysis;
  const before = start > 0 && !tokens[start - 1]?.after && isForeign(analysis, start - 1);
  const after = !tokens[end - 1]?.after && isForeign(analysis, end);
  return before || after;
}

const capitalised = (token: Token | undefined): boolean => /^\p{Lu}/u.test(token?.surface ?? "");

/** True when token `start` looks like a proper noun rather than a code switch. */
export function isProperNoun(
  { tokens, compiled }: Pick<Analysis, "tokens" | "compiled">,
  start: number,
): boolean {
  if (!capitalised(tokens[start])) return false;
  const previous = tokens[start - 1];
  if (previous && !/[.?!:]/.test(previous.after)) return true;
  // "Praia do Campeche" at the start of a sentence.
  const next = tokens[start + 1];
  return (
    capitalised(next) ||
    (compiled.name_connectors.has(next?.norm ?? "") && capitalised(tokens[start + 2]))
  );
}

/** True when two half-open token ranges `[a0, a1)` and `[b0, b1)` intersect. */
export const overlaps = (a: readonly [number, number], b: readonly [number, number]): boolean =>
  a[0] < b[1] && b[0] < a[1];

/** Words that belong to a glossary term, a person's name or Ignis's: never a switch. */
export function namedSpans({ matches }: Analysis): [number, number][] {
  return matches
    .filter(
      ({ value }) =>
        value.type === "term" || value.type === "participant" || value.type === "ignis",
    )
    .map(({ start, end }) => [start, end]);
}

/** True when the token at `end - 1` will not keep growing on a later ASR partial. */
export const settled = ({ update, tokens }: Analysis, end: number): boolean =>
  update.final ||
  end < tokens.length ||
  Boolean(tokens[end - 1]?.after) ||
  update.silence_ms >= SETTLED_MS;

/** Builds a Tier 1 `FIRE` gate result from the matched word or expression. */
export function draft(
  signal: Signal,
  language: Language,
  expression: string,
  meaning: string,
  said: string,
  kind: CardDraft["kind"] = "word_hint",
): GateResult {
  return {
    action: "FIRE",
    card: {
      kind,
      signal,
      language,
      expression,
      meaning,
      plain: null,
      meaning_source: null,
      example: null,
      said,
      candidates: null,
      tier: 1,
    },
  };
}

/** Builds an `ESCALATE` gate result for Tier 2 judge evaluation. */
export const escalate = (reason: EscalationReason): GateResult => ({ action: "ESCALATE", reason });
