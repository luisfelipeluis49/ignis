// The language of a sentence injected by the dev "say" path. A recogniser names the language of
// what it hears; the dev request has no field for it (13.5), so it is guessed here: the language
// with more words that are plainly its own, English when none stands out. For development only.
import type { Language } from "@ignis/contracts";
import { compile } from "../intelligence/compile.ts";
import { buildPack, type ContextPack } from "../intelligence/index.ts";
import { words } from "../intelligence/text.ts";

let pack: ContextPack | undefined;

export function devLanguage(text: string): Language {
  // All offered languages told apart, whoever the speaker is.
  pack ??= buildPack({
    company_id: "cmp_dev",
    session_id: "ses_dev",
    participants: [],
    terms: [],
    languages: ["en", "pt-BR", "es-419"],
  });
  const { vocabulary } = compile(pack);
  const said = words(text);
  const own = (language: Language) =>
    said.filter(
      (word) =>
        vocabulary.get(language)?.has(word) &&
        ![...vocabulary].some(([other, known]) => other !== language && known.has(word)),
    ).length;
  const en = own("en");
  const pt = own("pt-BR");
  const es = own("es-419");
  if (es > pt && es > en) return "es-419";
  if (pt > es && pt > en) return "pt-BR";
  return "en";
}
