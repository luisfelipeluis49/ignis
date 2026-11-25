// F7: which suggested sentences are worth showing. `decide()` never sees the model's text, so the
// caller asks before the request (`wantsSuggestion`) and after it (`keepSuggestion`).
import type { Language } from "@ignis/contracts";
import { compile } from "./compile.ts";
import { words } from "./text.ts";
import type { ContextPack, Intervention } from "./types.ts";

const MIN_WORDS = 4;
const MAX_GROWTH = 1.5;

/** After a shown word hint on a sentence of four words or more. */
export function wantsSuggestion(hint: Intervention, sentence: string): boolean {
  return hint.shown && hint.kind === "word_hint" && words(sentence).length >= MIN_WORDS;
}

/** Whether more of the words are plainly `language` than any other of the pack's languages. */
function writtenIn(text: string, language: Language, pack: ContextPack): boolean {
  const { vocabulary } = compile(pack);
  const said = words(text);
  const count = (own: Language) =>
    said.filter(
      (word) =>
        vocabulary.get(own)?.has(word) &&
        ![...vocabulary].some(([other, known]) => other !== own && known.has(word)),
    ).length;
  const wanted = count(language);
  return pack.languages.every((other) => other === language || count(other) < wanted);
}

/** The suggestion, or null when it must be dropped. `language` is the one being spoken. */
export function keepSuggestion(
  suggestion: string | null,
  original: string,
  language: Language,
  pack: ContextPack,
): string | null {
  const proposed = suggestion?.trim();
  if (!proposed) return null;
  if (words(original).length < MIN_WORDS) return null;
  if (words(proposed).join(" ") === words(original).join(" ")) return null;
  if (proposed.length > original.trim().length * MAX_GROWTH) return null;
  if (!writtenIn(proposed, language, pack)) return null;
  return proposed;
}
