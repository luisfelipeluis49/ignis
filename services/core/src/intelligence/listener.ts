// Listener help and misreading alerts (F4, F5, AGENTS.md 7.6): whether somebody else's sentence is looked at for a
// listener, what is explained and the record of its card. Pure. When a card may be on screen
// (spacing, word hints, the deadline) is the caller's, which owns the clock.
import type { Card, Language } from "@ignis/contracts";
import { compile } from "./compile.ts";
import { serious } from "./decide.ts";
import { askingIn } from "./gate.ts";
import type { MisreadCandidate } from "./pragmatics.ts";
import { words } from "./text.ts";
import type {
  ContextPack,
  GlossaryTerm,
  HistorySentence,
  Intervention,
  Participant,
  TranscriptUpdate,
} from "./types.ts";

const MIN_WORDS = 5;
/** An expression longer than this is a quote of what was said, which is not kept (8.4). */
const MAX_EXPRESSION_WORDS = 8;

export interface Explanation {
  /** "catalogue": a misreading alert (F5), whose text is an approved entry's. */
  source: "glossary" | "model" | "catalogue";
  /** Who found it (7.2): 1 the glossary automaton, 2 the model. */
  tier: 1 | 2;
  expression: string;
  meaning: string;
  plain: string | null;
  language: Language;
  /** What marks it as explained, so that it is explained once. */
  keys: string[];
}

type Said = Pick<TranscriptUpdate, "text" | "language" | "words">;

const key = (text: string) => words(text).join(" ");

/** A sentence of five words or more, in a language not the listener's own, and not delicate. */
export function looksForListenerHelp(
  sentence: Said,
  listener: Participant,
  pack: ContextPack,
  history: readonly HistorySentence[],
): boolean {
  if (!listener.on_ignis || words(sentence.text).length < MIN_WORDS) return false;
  const foreign = [sentence.language, ...sentence.words.map((w) => w.language)].some(
    (language) => language !== undefined && language !== listener.native_language,
  );
  // A question about a word gets an answer, and personal or serious talk gets nothing (7.2).
  return foreign && !askingIn(sentence.text, pack, null) && !serious(sentence, { pack, history });
}

/** Terms with a meaning the company wants explained. */
const explains = (term: GlossaryTerm): boolean =>
  term.kind !== "used_as_is" && term.meaning !== null;

function fromTerm(term: GlossaryTerm, said: string, tier: 1 | 2): Explanation {
  return {
    source: "glossary",
    tier,
    expression: term.surface,
    meaning: term.meaning as string,
    plain: term.plain,
    language: term.language,
    keys: [...new Set([key(term.surface), key(said)])],
  };
}

/** The company's glossary comes first (7.6): the sentence's first term not yet explained. */
export function explanationFromGlossary(
  sentence: Said,
  listener: Participant,
  pack: ContextPack,
  explained: ReadonlySet<string>,
): Explanation | null {
  const found = compile(pack)
    .automaton.search(words(sentence.text))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  for (const { value } of found) {
    if (value.type !== "term" || !explains(value.term)) continue;
    const { term } = value;
    if (term.language === listener.native_language || explained.has(key(term.surface))) continue;
    return fromTerm(term, term.surface, 1);
  }
  return null;
}

/** The language of the words that say the expression, when the recogniser tagged them. */
function languageOf(sentence: Said, said: string): Language {
  const wanted = new Set(words(said));
  const tags = new Set(
    sentence.words.filter((w) => words(w.text).some((t) => wanted.has(t))).map((w) => w.language),
  );
  const [only] = tags;
  return tags.size === 1 && only ? only : sentence.language;
}

/**
 * What a model found, checked: its words are in the sentence, it is short, it is not in the
 * listener's own language and not yet explained. A glossary meaning replaces the model's, and a
 * word the company uses as it is stays unexplained.
 */
export function explanationFromModel(
  card: Pick<Card, "expression" | "said" | "meaning" | "plain">,
  sentence: Said,
  listener: Participant,
  pack: ContextPack,
  explained: ReadonlySet<string>,
): Explanation | null {
  const { expression, meaning, plain } = card;
  if (!expression || !meaning) return null;
  const said = card.said ?? expression;
  const quoted = key(said);
  if (!quoted || !` ${key(sentence.text)} `.includes(` ${quoted} `)) return null;
  if ([expression, said].some((text) => words(text).length > MAX_EXPRESSION_WORDS)) return null;
  const keys = [...new Set([key(expression), quoted])];
  if (keys.some((k) => explained.has(k))) return null;
  const terms = keys.flatMap((k) => compile(pack).terms.get(k) ?? []);
  if (terms.some((term) => term.kind === "used_as_is")) return null;
  const term = terms.find(explains);
  const language = term?.language ?? languageOf(sentence, said);
  if (language === listener.native_language) return null;
  if (term) return fromTerm(term, said, 2);
  return { source: "model", tier: 2, expression, meaning, plain, language, keys };
}

/**
 * F5: the card of an entry the model agreed the sentence uses. Every word on it is the
 * catalogue's; the listener's candidates have a text in their own language.
 */
export function misreadExplanation(
  { entry, keys }: MisreadCandidate,
  listener: Participant,
): Explanation {
  return {
    source: "catalogue",
    tier: 2,
    expression: entry.expression,
    meaning: entry.intended_meaning[listener.native_language] as string,
    plain: null,
    language: entry.language,
    keys,
  };
}

export interface ListenerRecord {
  intervention_id: string;
  session_id: string;
  segment_id: string;
  listener_id: string;
  now: number;
  latency_ms: number;
  ttl_ms: number;
  dropped_reason: "late_drop" | null;
}

/** The record of a listener card, shown or dropped. */
export function listenerIntervention(found: Explanation, record: ListenerRecord): Intervention {
  const { intervention_id, listener_id, now, dropped_reason } = record;
  const { source } = found;
  const kind = source === "catalogue" ? "misread_alert" : "listener_explain";
  const signal = source === "catalogue" ? "misread_risk" : source === "glossary" ? "term" : "idiom";
  const { tier, expression, meaning, plain, language } = found;
  const card: Card = {
    intervention_id,
    kind,
    signal,
    targets: [listener_id],
    expression,
    meaning,
    language,
    plain,
    meaning_source: found.source,
    example: null,
    // Another person's words stay out of the card.
    said: null,
    candidates: null,
    tier,
    expires_at: new Date(now + record.ttl_ms).toISOString(),
  };
  return {
    intervention_id,
    session_id: record.session_id,
    segment_id: record.segment_id,
    kind,
    signal,
    target_user_id: listener_id,
    expression,
    meaning,
    plain,
    tier,
    latency_ms: record.latency_ms,
    shown: dropped_reason === null,
    dropped_reason,
    created_at: new Date(now).toISOString(),
    card: dropped_reason === null ? card : null,
  };
}
