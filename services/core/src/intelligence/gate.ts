// Tier 1 (AGENTS.md 7.2): pure, in-process, on every partial and final transcript. FIRE only for
// what needs no model; ESCALATE when the judge should look at the finished sentence.
import type { Language, Signal } from "@ignis/contracts";
import { type Asking, scanAsking } from "./asking.ts";
import { type Compiled, compile, type Phrase, ptEnSkeleton } from "./compile.ts";
import { EN_COMMON } from "./data/en_common.ts";
import { findPattern, type Match } from "./matcher.ts";
import { endsSentence, normalise, type Token, tokenise, trailsOff, words } from "./text.ts";
import type {
  CardDraft,
  ContextPack,
  EscalationReason,
  GateResult,
  LanguagePairKey,
  Participant,
  TranscriptUpdate,
} from "./types.ts";

const LONG_PAUSE_MS = 1200;
/** On a partial, silence after the last word long enough to call it finished. */
const SETTLED_MS = 500;
const LOW_CONFIDENCE = 0.75;
/** Common English words need lower confidence to escalate, preventing noisy-mic spam. */
const KNOWN_EN_LOW_CONFIDENCE = 0.6;
const INFINITIVE_MARKERS = new Set(["to", "will", "can", "could", "should", "must", "let's"]);
const PREDICATIVE_ONLY_EN = new Set([
  "ajar",
  "afraid",
  "alive",
  "alone",
  "asleep",
  "awake",
  "aware",
]);

interface Analysis {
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

function editDistance1(a: string, b: string): boolean {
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

function analyse(update: TranscriptUpdate, pack: ContextPack): Analysis {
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

const participant = (pack: ContextPack, user_id: string | null): Participant | undefined =>
  pack.participants.find((p) => p.user_id === user_id);

/** The native languages of the people whose stumble this sentence could be (7.3). */
function ownLanguages({ language: spoken, update, pack }: Analysis): Language[] {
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
function isForeign(analysis: Analysis, i: number): boolean {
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
function inForeignRun(analysis: Analysis, start: number, end: number): boolean {
  const { tokens } = analysis;
  const before = start > 0 && !tokens[start - 1]?.after && isForeign(analysis, start - 1);
  const after = !tokens[end - 1]?.after && isForeign(analysis, end);
  return before || after;
}

const capitalised = (token: Token | undefined): boolean => /^\p{Lu}/u.test(token?.surface ?? "");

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

export const overlaps = (a: readonly [number, number], b: readonly [number, number]): boolean =>
  a[0] < b[1] && b[0] < a[1];

/** Words that belong to a glossary term, a person's name or Ignis's: never a switch. */
function namedSpans({ matches }: Analysis): [number, number][] {
  return matches
    .filter(
      ({ value }) =>
        value.type === "term" || value.type === "participant" || value.type === "ignis",
    )
    .map(({ start, end }) => [start, end]);
}

const settled = ({ update, tokens }: Analysis, end: number): boolean =>
  update.final ||
  end < tokens.length ||
  Boolean(tokens[end - 1]?.after) ||
  update.silence_ms >= SETTLED_MS;

function draft(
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

const escalate = (reason: EscalationReason): GateResult => ({ action: "ESCALATE", reason });

/** 7.8: answer from the glossary or the lexicon; anything else goes to the judge. */
function answer(analysis: Analysis, asked: Asking): GateResult {
  const { compiled, pack, update, tokens, norms } = analysis;
  const [from, to] = asked.target;
  if (from >= to || !settled(analysis, to)) return escalate("asking_phrase");
  const key = norms.slice(from, to).join(" ");
  const said = tokens
    .slice(from, to)
    .map((token) => token.surface)
    .join(" ");
  const learning = participant(pack, update.user_id)?.learning_language;
  const found = compiled.entries.get(key) ?? [];
  const terms = compiled.terms.get(key) ?? [];
  // The language asked for; else the one the asker is learning, unless the word is already in it.
  const isIn = (language: Language) =>
    found.some((f) => f.language === language) && !found.some((f) => f.language !== language);
  const candidates = asked.wanted
    ? [asked.wanted]
    : [...(learning && !isIn(learning) ? [learning] : []), ...pack.languages];
  for (const language of candidates) {
    const term = terms.find((t) => t.meaning && t.meaning_language === language);
    const translation =
      term?.meaning ??
      found.find((f) => f.language !== language && f.entry.translations[language])?.entry
        .translations[language]?.[0];
    if (!translation) continue;
    if (asked.partner) return draft("asks_partner", language, translation, said, said, "word_hint");
    const signal = asked.ignis ? "asks_ignis" : "says_unknown";
    return draft(signal, language, translation, said, said, "asked_answer");
  }
  return escalate("asking_phrase");
}

function switchDraft(
  analysis: Analysis,
  span: readonly [number, number],
  translations: readonly string[] | undefined,
  skip: readonly [number, number][],
): GateResult | null {
  const { compiled, language: spoken, norms, tokens, update } = analysis;
  const [start, end] = span;
  const key = norms.slice(start, end).join(" ");
  if (
    !translations?.[0] ||
    compiled.vocabulary.get(spoken)?.has(key) ||
    compiled.homographs.get(spoken)?.has(key) ||
    skip.some((other) => overlaps(span, other)) ||
    isProperNoun(analysis, start) ||
    inForeignRun(analysis, start, end) ||
    compiled.quote_markers.get(spoken)?.has(norms[start - 1] ?? "") ||
    // The speaker found the word themselves in the same sentence (7.2).
    translations.some((form) => ` ${norms.join(" ")} `.includes(` ${words(form).join(" ")} `)) ||
    // A partial's last word may still grow ("guarda" before "-chuva").
    !(update.final || end < tokens.length || update.silence_ms >= SETTLED_MS)
  )
    return null;
  const said = tokens
    .slice(start, end)
    .map((token) => token.surface)
    .join(" ");
  return draft("code_switch", spoken, translations[0], said, said);
}

/** 7.1 case 1: one word or expression of the speaker's own language inside the other. */
function codeSwitch(analysis: Analysis, masked: [number, number][]): GateResult | null {
  const { compiled, language: spoken, matches, norms } = analysis;
  const own = ownLanguages(analysis);
  const skip = [...masked, ...namedSpans(analysis)];
  const found = matches
    .filter(({ value }) => value.type === "word" && own.includes(value.language))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  for (const { start, end, value } of found) {
    if (value.type !== "word") continue;
    if (end - start === 1 && start > 0) {
      const prev = norms[start - 1] ?? "";
      const candidates = compiled.compounds.get(value.language)?.get(norms[start] ?? "");
      if (
        candidates &&
        prev.length >= 4 &&
        !compiled.vocabulary.get(spoken)?.has(prev) &&
        !compiled.homographs.get(spoken)?.has(prev) &&
        !isProperNoun(analysis, start - 1)
      ) {
        const compound = candidates.find(({ prefix }) => editDistance1(prev, prefix));
        if (compound) {
          const hit = switchDraft(
            analysis,
            [start - 1, end],
            compound.entry.translations[spoken],
            skip,
          );
          if (hit) return hit;
          continue;
        }
      }
    }
    const hit = switchDraft(analysis, [start, end], value.entry.translations[spoken], skip);
    if (hit) return hit;
  }
  for (let i = 0; i < norms.length; i++) {
    for (const language of own) {
      const entry = compiled.cognates.get(language)?.get(norms[i] ?? "");
      if (!entry) continue;
      const hit = switchDraft(analysis, [i, i + 1], entry.translations[spoken], skip);
      if (hit) return hit;
    }
  }
  if (spoken === "en" && own.includes("pt-BR")) {
    for (let i = 0; i < norms.length; i++) {
      const norm = norms[i] ?? "";
      if (norm.length < 7 || EN_COMMON.has(norm)) continue;
      const entry = compiled.skeletons.get(ptEnSkeleton(norm));
      if (!entry) continue;
      const hit = switchDraft(analysis, [i, i + 1], entry.translations[spoken], skip);
      if (hit) return hit;
    }
  }
  return null;
}

/** 7.1 case 8: FIRE only when the words around show the misuse. */
function falseFriend(analysis: Analysis, masked: [number, number][]): GateResult | null {
  const { compiled, language: spoken, norms, tokens } = analysis;
  const skip = [...masked, ...namedSpans(analysis)];
  let suspect = false;
  for (const own of ownLanguages(analysis)) {
    const key: LanguagePairKey = `${spoken}__${own}`;
    for (const { friend, surface, patterns } of compiled.false_friends.get(key) ?? []) {
      const at = norms.indexOf(surface);
      if (at < 0 || skip.some((span) => overlaps([at, at + 1], span))) continue;
      const shown = patterns.some((pattern) => {
        const range = findPattern(pattern, norms);
        return range !== null && range[0] <= at && at < range[1];
      });
      if (!shown) suspect = true;
      else
        return draft(
          "false_friend",
          spoken,
          friend.expression,
          friend.meaning,
          tokens[at]?.surface ?? friend.surface,
        );
    }
  }
  return suspect ? escalate("false_friend") : null;
}

function isFilledPause(analysis: Analysis, start: number, end: number): boolean {
  const { tokens } = analysis;
  // Set off by punctuation or ending the sentence: "é" is also a verb, "like" a preposition.
  return end === tokens.length || Boolean(tokens[end - 1]?.after || tokens[start - 1]?.after);
}

function filledPauses(analysis: Analysis): [number, number][] {
  const { compiled, language, norms } = analysis;
  const found: [number, number][] = [];
  for (const pause of compiled.filled_pauses.get(language) ?? []) {
    for (let i = 0; i + pause.length <= norms.length; i++) {
      const end = i + pause.length;
      if (pause.every((word, k) => norms[i + k] === word) && isFilledPause(analysis, i, end))
        found.push([i, end]);
    }
  }
  return found;
}

function longPause({ tokens, gaps, update }: Analysis): boolean {
  const inside = gaps.some(
    (gap, i) => gap > LONG_PAUSE_MS && !endsSentence(tokens[i - 1] as Token),
  );
  const last = tokens.at(-1);
  return inside || (update.silence_ms > LONG_PAUSE_MS && last !== undefined && !endsSentence(last));
}

/** The sentence was begun again: dots in the middle, or the same words twice in a row. */
function restarted({ tokens, norms }: Analysis): boolean {
  if (tokens.slice(0, -1).some(trailsOff)) return true;
  return norms.some(
    (word, i) =>
      (word === norms[i + 1] && tokens[i]?.after !== "") ||
      (i + 3 < norms.length && word === norms[i + 2] && norms[i + 1] === norms[i + 3]),
  );
}

function cue(analysis: Analysis, masked: [number, number][]): EscalationReason | null {
  const { compiled, confidences, language, matches, norms, tokens, update } = analysis;
  const pauses = filledPauses(analysis);
  const last = tokens.at(-1);
  if (matches.some(({ value }) => value.type === "unknown_word")) return "asking_phrase";
  if (
    last &&
    (trailsOff(last) ||
      pauses.some(([, end]) => end === tokens.length) ||
      (!endsSentence(last) && compiled.dangling.get(language)?.has(last.norm)))
  )
    return "filled_pause";
  if (longPause(analysis)) return "long_pause";
  if (restarted(analysis)) return "restart";
  const patterns = [
    ...(compiled.not_understood.get(language) ?? []),
    ...(compiled.circumlocutions.get(language) ?? []),
  ];
  if (patterns.some((pattern) => findPattern(pattern, norms))) return "context";
  if (pauses.length > 0) return "filled_pause";
  const skip = [...masked, ...namedSpans(analysis)];
  const other = norms.some(
    (_, i) =>
      isForeign(analysis, i) &&
      !isProperNoun(analysis, i) &&
      !skip.some((span) => overlaps([i, i + 1], span)),
  );
  if (other) return "other_language";
  const isLearner = ownLanguages(analysis).length > 0;
  if (
    isLearner &&
    language === "en" &&
    norms.some(
      (norm, i) =>
        i > 0 &&
        PREDICATIVE_ONLY_EN.has(norm) &&
        INFINITIVE_MARKERS.has(norms[i - 1] ?? "") &&
        !tokens[i - 1]?.after &&
        !isProperNoun(analysis, i) &&
        !skip.some((span) => overlaps([i, i + 1], span)),
    )
  )
    return "other_language";
  const suspect =
    isLearner &&
    update.words.length > 0 &&
    norms.some((norm, i) => {
      if (
        norm.length < 4 ||
        compiled.vocabulary.get(language)?.has(norm) ||
        compiled.homographs.get(language)?.has(norm) ||
        isProperNoun(analysis, i) ||
        skip.some((span) => overlaps([i, i + 1], span)) ||
        compiled.quote_markers.get(language)?.has(norms[i - 1] ?? "")
      )
        return false;
      const conf = confidences[i];
      if (language === "en") {
        // Any non-English OOV token escalates (open-vocabulary PT switches); known English words
        // only escalate when acoustic confidence is markedly low.
        if (!EN_COMMON.has(norm)) return true;
        return conf !== undefined && conf < KNOWN_EN_LOW_CONFIDENCE;
      }
      return conf !== undefined && conf < LOW_CONFIDENCE;
    });
  return suspect ? "other_language" : null;
}

export function gate(update: TranscriptUpdate, pack: ContextPack): GateResult {
  const analysis = analyse(update, pack);
  if (analysis.tokens.length === 0) return { action: "DROP" };
  const { asked, masked } = scanAsking(
    analysis.tokens,
    analysis.matches,
    analysis.compiled,
    update.user_id,
  );
  if (asked) return answer(analysis, asked);
  const switched = codeSwitch(analysis, masked);
  if (switched) return switched;
  const friend = falseFriend(analysis, masked);
  if (friend) return friend;
  const reason = cue(analysis, masked);
  return reason ? escalate(reason) : { action: "DROP" };
}

/** The question in a sentence, if it is one (used again by `decide()`). */
export function askingIn(text: string, pack: ContextPack, speaker: string | null): Asking | null {
  const compiled = compile(pack);
  const tokens = tokenise(normalise(text));
  const matches = compiled.automaton.search(tokens.map((token) => token.norm));
  return scanAsking(tokens, matches, compiled, speaker).asked;
}
