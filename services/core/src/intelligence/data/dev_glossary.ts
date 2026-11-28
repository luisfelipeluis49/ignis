// Development glossary until companies have their own (M6): words many Brazilian teams and their
// colleagues say as they are, so they are never hinted (AGENTS.md 7.2).
// Reviewed 2026-11-28 (#19); originally written by a coding agent.
import type { Language } from "@ignis/contracts";
import type { GlossaryTerm } from "../types.ts";

const asIs = (language: Language, words: string): GlossaryTerm[] =>
  words.split(",").map((surface) => ({
    surface,
    normalized: surface.toLowerCase(),
    language,
    kind: "used_as_is",
    meaning: null,
    meaning_language: null,
    plain: null,
  }));

export const DEV_USED_AS_IS: readonly GlossaryTerm[] = [
  ...asIs(
    "en",
    "deploy,sprint,standup,daily,backlog,PR,hotfix,release,rollback,staging,merge,branch,commit," +
      "bug,dashboard,feedback,call,email,link,onboarding",
  ),
  ...asIs(
    "pt-BR",
    "reunião,feijoada,brigadeiro,farofa,pão de queijo,caipirinha,saudade,iFood,Nubank,Itaú," +
      "Havaianas",
  ),
];
