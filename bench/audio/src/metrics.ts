// The metrics of AGENTS.md 10.2, from text alone, so they work for engines that give no language
// per word. Results are counts and timings; no text leaves this module.
import { align } from "./align.ts";
import type { Labels, Language, Word } from "./corpus.ts";
import { endFrame, type FileRun, type Heard, startFrame } from "./runner.ts";
import { fold, similarity, tokens } from "./text.ts";

/**
 * What became of a switch word.
 * strict: written as itself. lenient: as itself but for accents or word breaks.
 * translated: one of its listed translations. misspelt: close to it. dropped: nothing there.
 * other: something else there.
 */
export const OUTCOMES = [
  "strict",
  "lenient",
  "translated",
  "misspelt",
  "dropped",
  "other",
] as const;
export type Outcome = (typeof OUTCOMES)[number];

const MISSPELT_SIMILARITY = 0.7;
const NEIGHBOURS = 2;

// Common words of one language of the pair and not the other, so that a word translated into the
// other language is recognised as a switch the engine made up. Data, keyed by language (7.10).
const FUNCTION_WORDS: Record<Language, string> = {
  en: "the i you we they my your our and to of is are was it that this with for need have will not",
  "pt-BR":
    "eu você nós eles meu minha nosso e o os uma um não que de para com preciso vou está isso",
  "es-419":
    "yo tú nosotros ellos mi nuestro y el los una un no que de para con necesito voy está eso",
};

export type Lexicon = Map<Language, Set<string>>;

/** The words of each language: those of the corpus, listed translations and function words. */
export function lexicon(all: Labels[]): Lexicon {
  const words: Lexicon = new Map();
  const add = (language: Language, text: string) => {
    let set = words.get(language);
    if (!set) {
      set = new Set(tokens(FUNCTION_WORDS[language]).map(fold));
      words.set(language, set);
    }
    for (const token of tokens(text)) set.add(fold(token));
  };
  for (const labels of all)
    for (const utterance of labels.utterances)
      for (const word of utterance.words) {
        add(word.lang, word.w);
        for (const translation of word.translations ?? []) add(utterance.language, translation);
      }
  return words;
}

export interface Count {
  hit: number;
  total: number;
}

export interface Direction {
  outcomes: Record<Outcome, number>;
  /** Main-language words within two words of a switch that were written as themselves. */
  neighbours: Count;
  /** Main-language words that came out as a word of another language. */
  falseSwitches: Count;
}

export interface FileScore {
  /** Keyed "pt-BR in en": the language of the switch words, then that of the sentence. */
  directions: Map<string, Direction>;
  wordErrors: Count;
  /**
   * End of the last word of an utterance to the final that holds it, ms. Not measured where that
   * word was dropped or its final was abandoned.
   */
  finalMs: number[];
  /** Finals the adapter made itself (hit) out of all finals. */
  abandoned: Count;
  utterances: number;
  /** End of a switch word to the first result that holds it, ms. */
  partialMs: number[];
  switchWords: number;
}

export function emptyDirection(): Direction {
  return {
    outcomes: { strict: 0, lenient: 0, translated: 0, misspelt: 0, dropped: 0, other: 0 },
    neighbours: { hit: 0, total: 0 },
    falseSwitches: { hit: 0, total: 0 },
  };
}

/** The direction of a sentence that has no switch: from the other language of the pair. */
function otherOfPair(labels: Labels, main: Language): string {
  const [a, b] = labels.languagePair.split("__");
  return `${a === main ? b : a} in ${main}`;
}

interface Placed {
  word: Word;
  main: Language;
  utterance: number;
  position: number;
  /** Its tokens, as a range of the reference tokens. */
  from: number;
  to: number;
}

const joined = (list: string[]) => list.map(fold).join("");

/** Whether some run of up to `longest` tokens passes the test. */
function someRun(list: string[], longest: number, test: (run: string) => boolean): boolean {
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j <= Math.min(list.length, i + longest); j++)
      if (test(joined(list.slice(i, j)))) return true;
  return false;
}

export function scoreFile(labels: Labels, run: FileRun, words: Lexicon): FileScore {
  const reference: string[] = [];
  const placed: Placed[] = [];
  labels.utterances.forEach((utterance, u) => {
    utterance.words.forEach((word, position) => {
      const from = reference.length;
      reference.push(...tokens(word.w));
      const main = utterance.language;
      placed.push({ word, main, utterance: u, position, from, to: reference.length });
    });
  });
  const hypothesis: string[] = [];
  /** For each hypothesis token, the final holding it. */
  const held: Heard[] = [];
  const finals = run.results.filter((r) => r.kind === "final");
  for (const result of finals)
    for (const token of tokens(result.text)) {
      hypothesis.push(token);
      held.push(result);
    }
  const { pairs, errors } = align(reference, hypothesis);

  const exact = (i: number) => {
    const j = pairs[i];
    return typeof j === "number" && hypothesis[j] === reference[i];
  };
  const written = (p: Placed) => {
    for (let i = p.from; i < p.to; i++) {
      if (!exact(i)) return false;
      if (i > p.from && pairs[i] !== (pairs[i - 1] as number) + 1) return false;
    }
    return true;
  };
  /** What the engine wrote between the nearest correct words on either side. */
  const region = (p: Placed) => {
    let low = -1;
    let high = hypothesis.length;
    for (let i = p.from - 1; i >= 0; i--)
      if (exact(i)) {
        low = pairs[i] as number;
        break;
      }
    for (let i = p.to; i < reference.length; i++)
      if (exact(i)) {
        high = pairs[i] as number;
        break;
      }
    return hypothesis.slice(low + 1, high);
  };

  const outcome = (p: Placed): Outcome => {
    if (written(p)) return "strict";
    const there = region(p);
    const own = reference.slice(p.from, p.to);
    const target = joined(own);
    const longest = own.length + 1;
    if (someRun(there, longest, (r) => r === target)) return "lenient";
    for (const translation of p.word.translations ?? []) {
      const wanted = tokens(translation);
      const text = joined(wanted);
      if (someRun(there, wanted.length + 1, (r) => r === text)) return "translated";
    }
    if (someRun(there, longest, (r) => similarity(r, target) >= MISSPELT_SIMILARITY))
      return "misspelt";
    return pairs.slice(p.from, p.to).every((j) => j === null) ? "dropped" : "other";
  };

  const directions = new Map<string, Direction>();
  const direction = (key: string) => {
    let found = directions.get(key);
    if (!found) {
      found = emptyDirection();
      directions.set(key, found);
    }
    return found;
  };
  const isSwitch = (p: Placed) => p.word.lang !== p.main;
  const keyOf = (p: Placed) => `${p.word.lang} in ${p.main}`;
  const switches = placed.filter(isSwitch);
  for (const p of switches) direction(keyOf(p)).outcomes[outcome(p)]++;

  for (const p of placed) {
    if (isSwitch(p)) continue;
    const same = switches.filter((s) => s.utterance === p.utterance);
    const near = same.find((s) => Math.abs(s.position - p.position) <= NEIGHBOURS);
    const into = near ?? same[0];
    const counts = direction(into ? keyOf(into) : otherOfPair(labels, p.main));
    if (near) {
      counts.neighbours.total++;
      if (written(p)) counts.neighbours.hit++;
    }
    counts.falseSwitches.total++;
    const switched = pairs.slice(p.from, p.to).some((j, offset) => {
      if (j === null) return false;
      const got = fold(hypothesis[j] as string);
      if (got === fold(reference[p.from + offset] as string)) return false;
      if (words.get(p.main)?.has(got)) return false;
      return [...words].some(([language, set]) => language !== p.main && set.has(got));
    });
    if (switched) counts.falseSwitches.hit++;
  }

  const finalMs: number[] = [];
  labels.utterances.forEach((utterance, u) => {
    const last = utterance.words.at(-1) as Word;
    const sent = run.sentAt.get(endFrame(last.end));
    const final = placed.find(
      (p) => p.utterance === u && p.position === utterance.words.length - 1,
    );
    let holding: Heard | undefined;
    for (let i = final?.from ?? 0; i < (final?.to ?? 0); i++) {
      const j = pairs[i];
      if (typeof j === "number") holding = held[j];
    }
    // A dropped last word has no final to time; an abandoned final's time is ours.
    if (sent === undefined || !holding || holding.abandoned) return;
    // A final from before the last word was sent cannot hold the end of the sentence.
    if (holding.atMs >= sent) finalMs.push(holding.atMs - sent);
  });

  // From the text, not the words: some engines' partials carry no words (ElevenLabs).
  const heard = run.results.map((r) => ({ atMs: r.atMs, tokens: tokens(r.text) }));
  const partialMs: number[] = [];
  for (const p of switches) {
    const begun = run.sentAt.get(startFrame(p.word.start));
    const ended = run.sentAt.get(endFrame(p.word.end));
    if (begun === undefined || ended === undefined) continue;
    const own = reference.slice(p.from, p.to);
    const first = heard.find(
      (r) => r.atMs >= begun && r.tokens.some((_, i) => own.every((t, k) => r.tokens[i + k] === t)),
    );
    if (first) partialMs.push(Math.max(0, first.atMs - ended));
  }

  return {
    directions,
    wordErrors: { hit: errors, total: reference.length },
    finalMs,
    abandoned: { hit: finals.filter((f) => f.abandoned).length, total: finals.length },
    utterances: labels.utterances.length,
    partialMs,
    switchWords: switches.length,
  };
}
