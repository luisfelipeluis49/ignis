// What is built once from a context pack and cached by the pack object (9.1).

import type { Language } from "@ignis/contracts";
import { EN_COMMON } from "./data/en_common.ts";
import { INTERPRETER_DATA } from "./data/interpreter.ts";
import { LANGUAGE_DATA } from "./data/languages.ts";
import { AhoCorasick, compilePattern, type Pattern } from "./matcher.ts";
import { words } from "./text.ts";
import type { ContextPack, FalseFriend, GlossaryTerm, LexiconEntry } from "./types.ts";

/**
 * Normalizes predictable Portuguese->English ASR phonetic corruptions (e.g. "guarda-chuva" ->
 * "guadashuva" or "guardachuva") for guarded OOV matching.
 */
export function ptEnSkeleton(surface: string): string {
  return surface
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[-\s]+/g, "")
    .replaceAll("ch", "sh")
    .replaceAll("lh", "l")
    .replaceAll("ll", "l")
    .replaceAll("nh", "n")
    .replace(/([aeo])r([bcdfghjklmnpqstvwxyz])/g, "$1$2")
    .replace(/(.)\1+/g, "$1");
}

export type Phrase =
  | { type: "word"; language: Language; entry: LexiconEntry }
  | { type: "term"; term: GlossaryTerm }
  | { type: "asking" }
  | { type: "unknown_word" }
  | { type: "opener" }
  | { type: "in_language"; language: Language }
  | { type: "participant"; user_id: string }
  | { type: "ignis" };

export interface CompiledFalseFriend {
  friend: FalseFriend;
  surface: string;
  patterns: Pattern[];
}

export interface CompoundEntry {
  prefix: string;
  entry: LexiconEntry;
}

export interface Compiled {
  automaton: AhoCorasick<Phrase>;
  /** Single words known to belong to a language, including the ones it shares. */
  vocabulary: Map<Language, Set<string>>;
  homographs: Map<Language, Set<string>>;
  /** Function words unique to one pack language (excludes shared/homograph words). */
  function_words: Map<Language, Set<string>>;
  /** Cross-lingual orthographic drift (e.g. Spanish "planilla" for PT "planilha"). */
  cognates: Map<Language, Map<string, LexiconEntry>>;
  /** Unique PT->EN ASR phonetic skeletons for long (len >= 7) PT lexicon entries. */
  skeletons: Map<string, LexiconEntry>;
  /** Two-word spaced/hyphenated entries keyed by second token when both parts have length >= 4. */
  compounds: Map<Language, Map<string, CompoundEntry[]>>;
  /** Lexicon and glossary entries by their words joined with a space. */
  entries: Map<string, { language: Language; entry: LexiconEntry }[]>;
  terms: Map<string, GlossaryTerm[]>;
  false_friends: Map<string, CompiledFalseFriend[]>;
  filled_pauses: Map<Language, string[][]>;
  dangling: Map<Language, Set<string>>;
  quote_markers: Map<Language, Set<string>>;
  /** Of every language of the pack: a name keeps its own wherever it is said. */
  name_connectors: Set<string>;
  articles: Set<string>;
  not_understood: Map<Language, Pattern[]>;
  circumlocutions: Map<Language, Pattern[]>;
  serious: Pattern[];
}

const cache = new WeakMap<ContextPack, Compiled>();

export function compile(pack: ContextPack): Compiled {
  const known = cache.get(pack);
  if (known) return known;
  const compiled: Compiled = {
    automaton: new AhoCorasick<Phrase>(),
    vocabulary: new Map(),
    homographs: new Map(),
    function_words: new Map(),
    cognates: new Map(),
    skeletons: new Map(),
    compounds: new Map(),
    entries: new Map(),
    terms: new Map(),
    false_friends: new Map(),
    filled_pauses: new Map(),
    dangling: new Map(),
    quote_markers: new Map(),
    name_connectors: new Set(),
    articles: new Set(),
    not_understood: new Map(),
    circumlocutions: new Map(),
    serious: [],
  };
  const rawFunctionWords = new Map<Language, Set<string>>();
  const add = (phrase: string, value: Phrase) => compiled.automaton.add(words(phrase), value);

  for (const language of pack.languages) {
    const data = LANGUAGE_DATA[language];
    const vocabulary = new Set<string>();
    const fnWords = new Set(words(data?.function_words ?? ""));
    rawFunctionWords.set(language, fnWords);
    for (const word of fnWords) vocabulary.add(word);
    const compounds = new Map<string, CompoundEntry[]>();
    for (const entry of pack.lexicons[language] ?? []) {
      const spoken = words(entry.surface);
      // A recogniser may write a hyphenated word as two.
      const spaced = words(entry.surface.replaceAll("-", " "));
      for (const form of spaced.length === spoken.length ? [spoken] : [spoken, spaced]) {
        const key = form.join(" ");
        const list = compiled.entries.get(key) ?? [];
        list.push({ language, entry });
        compiled.entries.set(key, list);
        compiled.automaton.add(form, { type: "word", language, entry });
      }
      const [prefix, tail] = spaced;
      if (spaced.length === 2 && prefix && tail && prefix.length >= 4 && tail.length >= 4) {
        const list = compounds.get(tail) ?? [];
        list.push({ prefix, entry });
        compounds.set(tail, list);
      }
      if (spoken.length === 1) vocabulary.add(spoken[0] as string);
    }
    compiled.compounds.set(language, compounds);
    compiled.vocabulary.set(language, vocabulary);
    compiled.homographs.set(language, new Set(words(data?.homographs ?? "")));
    compiled.filled_pauses.set(language, (pack.filled_pauses[language] ?? []).map(words));
    for (const phrase of pack.asking_phrases[language] ?? []) add(phrase, { type: "asking" });
    // "Ignis, can you translate fila?" asks for a word (7.9): only after the name.
    for (const phrase of INTERPRETER_DATA[language]?.asks_word ?? [])
      for (const name of pack.name_variants) add(`${name} ${phrase}`, { type: "asking" });
    for (const phrase of pack.filled_pauses[language] ?? []) add(phrase, { type: "opener" });
    if (!data) continue;
    for (const phrase of data.unknown_word_phrases) add(phrase, { type: "unknown_word" });
    for (const phrase of data.openers) add(phrase, { type: "opener" });
    for (const [wanted, phrases] of Object.entries(data.in_language))
      for (const phrase of phrases)
        add(phrase, { type: "in_language", language: wanted as Language });
    for (const article of data.articles) compiled.articles.add(article);
    compiled.dangling.set(language, new Set(data.dangling));
    for (const word of data.name_connectors) compiled.name_connectors.add(word);
    compiled.quote_markers.set(language, new Set(data.quote_markers));
    compiled.not_understood.set(language, data.not_understood.map(compilePattern));
    compiled.circumlocutions.set(language, data.circumlocutions.map(compilePattern));
    compiled.serious.push(...data.serious.map(compilePattern));
  }

  for (const language of pack.languages) {
    const unique = new Set<string>();
    const raw = rawFunctionWords.get(language);
    if (raw) {
      for (const word of raw) {
        if (compiled.homographs.get(language)?.has(word)) continue;
        const shared = pack.languages.some(
          (other) =>
            other !== language &&
            (rawFunctionWords.get(other)?.has(word) || compiled.homographs.get(other)?.has(word)),
        );
        if (!shared) unique.add(word);
      }
    }
    compiled.function_words.set(language, unique);
  }

  const ptCognates = new Map<string, LexiconEntry>();
  if (pack.languages.includes("pt-BR")) {
    for (const entry of pack.lexicons["pt-BR"] ?? []) {
      const form = words(entry.surface);
      if (form.length !== 1) continue;
      const word = form[0] as string;
      if (word.length < 5 || (!word.includes("lh") && !word.includes("nh"))) continue;
      const twin = word.replaceAll("lh", "ll").replaceAll("nh", "ñ");
      if (twin === word) continue;
      const collides = pack.languages.some(
        (other) =>
          other !== "pt-BR" &&
          (compiled.vocabulary.get(other)?.has(twin) || compiled.homographs.get(other)?.has(twin)),
      );
      if (!collides) ptCognates.set(twin, entry);
    }
  }
  compiled.cognates.set("pt-BR", ptCognates);

  if (pack.languages.includes("pt-BR") && pack.languages.includes("en")) {
    const ambiguous = new Set<string>();
    for (const entry of pack.lexicons["pt-BR"] ?? []) {
      const fused = entry.surface.replace(/[-\s]+/g, "");
      if (fused.length < 7) continue;
      const key = ptEnSkeleton(entry.surface);
      if (key.length < 6 || EN_COMMON.has(key)) continue;
      if (ambiguous.has(key)) continue;
      const existing = compiled.skeletons.get(key);
      if (existing && existing.translations.en?.[0] !== entry.translations.en?.[0]) {
        compiled.skeletons.delete(key);
        ambiguous.add(key);
      } else {
        compiled.skeletons.set(key, entry);
      }
    }
  }

  for (const term of pack.terms) {
    const key = words(term.surface).join(" ");
    compiled.terms.set(key, [...(compiled.terms.get(key) ?? []), term]);
    add(term.surface, { type: "term", term });
  }

  for (const participant of pack.participants) {
    const full = words(participant.display_name);
    const value: Phrase = { type: "participant", user_id: participant.user_id };
    compiled.automaton.add(full, value);
    if (full.length > 1) compiled.automaton.add(full.slice(0, 1), value);
  }
  for (const variant of pack.name_variants) add(variant, { type: "ignis" });

  for (const [key, friends] of Object.entries(pack.false_friends)) {
    compiled.false_friends.set(
      key,
      (friends ?? []).map((friend) => ({
        friend,
        surface: words(friend.surface).join(" "),
        patterns: friend.patterns.map(compilePattern),
      })),
    );
  }

  compiled.automaton.build();
  cache.set(pack, compiled);
  return compiled;
}
