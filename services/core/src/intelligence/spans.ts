// The hover spans of a shared transcript line (D-016, D-078): company terms and idioms, approved
// culture-bound expressions and language switches. Kept with every meaning there is; a reader gets
// English, or the language they translate into. Pure, no model.
// It takes nothing but the line and the language data: no hint, card or person.
import type { Language, SharedSpan } from "@ignis/contracts";
import { compile } from "./compile.ts";
import { isProperNoun, overlaps } from "./gate.ts";
import { entryKey, findEntry, type PragmaticEntry } from "./pragmatics.ts";
import { tokenise } from "./text.ts";
import type { ContextPack } from "./types.ts";

/** A span as kept: `meanings` by the language each is written in. */
export interface StoredSpan {
  start: number;
  end: number;
  kind: SharedSpan["kind"];
  meanings: Partial<Record<Language, string>>;
  /** A culture span's catalogue entry and version (entryKey). */
  entry?: string;
}

interface Found {
  /** Words [from, to). */
  words: [number, number];
  /** The lower rank wins an overlap. */
  rank: number;
  kind: SharedSpan["kind"];
  meanings: StoredSpan["meanings"];
  entry?: string;
}

/** `text` must be NFC: `start` and `end` index it. */
export function lineSpans(
  text: string,
  language: Language,
  pack: ContextPack,
  culture: readonly PragmaticEntry[] = [],
): StoredSpan[] {
  const compiled = compile(pack);
  const tokens = tokenise(text);
  const norms = tokens.map((token) => token.norm);
  const matches = compiled.automaton.search(norms);
  const named = matches
    .filter(({ value }) => ["term", "participant", "ignis"].includes(value.type))
    .map(({ start, end }): [number, number] => [start, end]);
  const found: Found[] = [];

  for (const { start, end, value } of matches) {
    const words: [number, number] = [start, end];
    if (value.type === "term") {
      const { kind, meaning, meaning_language } = value.term;
      if (kind === "used_as_is" || !meaning || !meaning_language) continue;
      const meanings = { [meaning_language]: meaning };
      found.push({ words, rank: 0, kind: kind === "idiom" ? "idiom" : "term", meanings });
    } else if (value.type === "word" && value.language !== language) {
      const meanings: StoredSpan["meanings"] = {};
      for (const [into, forms] of Object.entries(value.entry.translations))
        if (forms[0]) meanings[into as Language] = forms[0];
      const key = norms.slice(start, end).join(" ");
      if (
        !Object.keys(meanings).length ||
        compiled.vocabulary.get(language)?.has(key) ||
        compiled.homographs.get(language)?.has(key) ||
        named.some((other) => overlaps(words, other)) ||
        isProperNoun({ tokens, compiled }, start)
      )
        continue;
      found.push({ words, rank: 2, kind: "switch", meanings });
    }
  }
  // Approved entries only (findEntry), said in the language the line is in.
  for (const entry of culture) {
    if (entry.language !== language) continue;
    const words = findEntry(entry, norms);
    if (!words) continue;
    const { intended_meaning: meanings } = entry;
    found.push({ words, rank: 1, kind: "culture", meanings, entry: entryKey(entry) });
  }

  // Where each word is in the text; null when it was split in a way the text does not show.
  let from = 0;
  const places = tokens.map(({ surface }): [number, number] | null => {
    const at = text.indexOf(surface, from);
    if (at < 0) return null;
    from = at + surface.length;
    return [at, from];
  });

  const kept: Found[] = [];
  const length = ({ words: [a, b] }: Found) => b - a;
  for (const next of found.sort((a, b) => a.rank - b.rank || length(b) - length(a)))
    if (!kept.some((other) => overlaps(next.words, other.words))) kept.push(next);
  return kept
    .flatMap(({ words: [first, past], kind, meanings, entry }) => {
      const start = places[first]?.[0];
      const end = places[past - 1]?.[1];
      if (start === undefined || end === undefined) return [];
      return [{ start, end, kind, meanings, ...(entry ? { entry } : {}) }];
    })
    .sort((a, b) => a.start - b.start);
}

/**
 * What a reader is shown (D-016): meanings in English, or in the language they translate into. A
 * term or expression without one is shown in the language it was written in; a switch without one
 * is a word the reader's language already has, so it is left out. A culture span is shown only
 * while its entry is approved as it was when the line was kept (`culture`, by entryKey).
 */
export function shownSpans(
  spans: readonly StoredSpan[],
  into: Language = "en",
  culture: ReadonlySet<string> = new Set(),
): SharedSpan[] {
  return spans.flatMap(({ start, end, kind, meanings, entry }) => {
    if (kind === "culture" && !(entry && culture.has(entry))) return [];
    const [meaning_language, meaning] =
      ([into, "en"] as const)
        .flatMap((l) => (meanings[l] ? [[l, meanings[l]] as const] : []))
        .at(0) ?? (kind === "switch" ? [] : (Object.entries(meanings)[0] ?? []));
    if (!meaning_language || !meaning) return [];
    return [{ start, end, kind, meaning, meaning_language: meaning_language as Language }];
  });
}
