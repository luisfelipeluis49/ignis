// Building a context pack from the language data (AGENTS.md 9.1). Plain data only.
import type { Language } from "@ignis/contracts";
import { CONCEPTS } from "./data/concepts.ts";
import { FALSE_FRIENDS } from "./data/false_friends.ts";
import { LANGUAGE_DATA } from "./data/languages.ts";
import nameVariants from "./data/name_variants.json" with { type: "json" };
import type {
  ContextPack,
  DecisionSettings,
  FalseFriend,
  GlossaryTerm,
  LanguagePairKey,
  LexiconEntry,
  Participant,
} from "./types.ts";

/** Provisional until the benchmark sets thresholds per signal (docs/plans/M3.md). */
export const DEFAULT_SETTINGS: DecisionSettings = {
  thresholds: {},
  default_threshold: 0.5,
  card_ttl_ms: 8000,
  hint_deadline_ms: 2000,
  listener_deadline_ms: 3000,
  listener_min_gap_ms: 8000,
};

function lexicon(language: Language, others: readonly Language[]): LexiconEntry[] {
  const entries = new Map<string, LexiconEntry>();
  for (const concept of CONCEPTS) {
    for (const surface of concept[language]?.split("|") ?? []) {
      const entry = entries.get(surface) ?? { surface, translations: {} };
      for (const other of others) {
        const forms = concept[other]?.split("|");
        if (!forms) continue;
        entry.translations[other] = [...new Set([...(entry.translations[other] ?? []), ...forms])];
      }
      entries.set(surface, entry);
    }
  }
  return [...entries.values()];
}

export interface PackInput {
  company_id: string;
  session_id: string;
  participants: Participant[];
  terms: GlossaryTerm[];
  /** Defaults to every language a participant has or is learning. */
  languages?: Language[];
}

export function buildPack(input: PackInput): ContextPack {
  const languages = input.languages ?? [
    ...new Set(
      input.participants.flatMap((p) =>
        p.learning_language ? [p.native_language, p.learning_language] : [p.native_language],
      ),
    ),
  ];
  const pack: ContextPack = {
    company_id: input.company_id,
    session_id: input.session_id,
    languages,
    participants: input.participants,
    terms: input.terms,
    lexicons: {},
    false_friends: {},
    asking_phrases: {},
    filled_pauses: {},
    name_variants: nameVariants.variants,
  };
  for (const language of languages) {
    const others = languages.filter((other) => other !== language);
    pack.lexicons[language] = lexicon(language, others);
    const data = LANGUAGE_DATA[language];
    if (data) {
      pack.asking_phrases[language] = data.asking_phrases;
      pack.filled_pauses[language] = data.filled_pauses;
    }
    for (const own of others) {
      const key: LanguagePairKey = `${language}__${own}`;
      const known = FALSE_FRIENDS[key];
      if (!known) continue;
      pack.false_friends[key] = known.flatMap((friend) =>
        friend.forms.map(
          (surface): FalseFriend => ({
            surface,
            expression: friend.expression,
            meaning: friend.meaning,
            patterns: friend.patterns.map((pattern) => pattern.replaceAll("~", surface)),
          }),
        ),
      );
    }
  }
  return pack;
}
