// The language of a sentence injected by the dev "say" path. A recogniser names the language of
// what it hears; the dev request has no field for it (13.5), so it is guessed here: the language
// with more words that are plainly its own, English when neither has. For development only.
import type { Language } from "@ignis/contracts";
import { compile } from "../intelligence/compile.ts";
import type { ContextPack } from "../intelligence/index.ts";
import { words } from "../intelligence/text.ts";
import { sessionPack } from "./participants.ts";

let pack: ContextPack | undefined;

export function devLanguage(text: string): Language {
  // The two languages the guess tells apart, whoever the speaker is.
  pack ??= sessionPack("cmp_dev", "ses_dev", {
    user_id: "usr_dev",
    display_name: "usr_dev",
    native_language: "pt-BR",
    learning_language: "en",
  });
  const { vocabulary } = compile(pack);
  const said = words(text);
  const own = (language: Language) =>
    said.filter(
      (word) =>
        vocabulary.get(language)?.has(word) &&
        ![...vocabulary].some(([other, known]) => other !== language && known.has(word)),
    ).length;
  return own("pt-BR") > own("en") ? "pt-BR" : "en";
}
