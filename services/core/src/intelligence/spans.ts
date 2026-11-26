// The hover spans of a shared transcript line (D-016, D-078): company terms and idioms, approved
// culture-bound expressions and language switches, with meanings in English. Pure, no model.
// It takes nothing but the line and the language data: no hint, card or person.
import type { Language, SharedSpan } from "@ignis/contracts";
import { compile } from "./compile.ts";
import { isProperNoun, overlaps } from "./gate.ts";
import { compilePattern, findPattern } from "./matcher.ts";
import { tokenise } from "./text.ts";
import type { ContextPack } from "./types.ts";

/** A culture-bound expression a person has approved; its meaning is in English. */
export interface CultureEntry {
  pattern: string;
  meaning: string;
}

interface Found {
  /** Words [from, to). */
  words: [number, number];
  /** The lower rank wins an overlap. */
  rank: number;
  kind: SharedSpan["kind"];
  meaning: string;
}

/** `text` must be NFC: `start` and `end` index it. */
export function lineSpans(
  text: string,
  language: Language,
  pack: ContextPack,
  culture: readonly CultureEntry[] = [],
): SharedSpan[] {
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
      if (kind === "used_as_is" || !meaning || meaning_language !== "en") continue;
      found.push({ words, rank: 0, kind: kind === "idiom" ? "idiom" : "term", meaning });
    } else if (value.type === "word" && value.language !== language && value.language !== "en") {
      const meaning = value.entry.translations.en?.[0];
      const key = norms.slice(start, end).join(" ");
      if (
        !meaning ||
        compiled.vocabulary.get(language)?.has(key) ||
        compiled.homographs.get(language)?.has(key) ||
        named.some((other) => overlaps(words, other)) ||
        isProperNoun({ tokens, compiled }, start)
      )
        continue;
      found.push({ words, rank: 2, kind: "switch", meaning });
    }
  }
  for (const { pattern, meaning } of culture) {
    const words = findPattern(compilePattern(pattern), norms);
    if (words) found.push({ words, rank: 1, kind: "culture", meaning });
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
    .flatMap(({ words: [first, past], kind, meaning }) => {
      const start = places[first]?.[0];
      const end = places[past - 1]?.[1];
      if (start === undefined || end === undefined) return [];
      return [{ start, end, kind, meaning, meaning_language: "en" as const }];
    })
    .sort((a, b) => a.start - b.start);
}
