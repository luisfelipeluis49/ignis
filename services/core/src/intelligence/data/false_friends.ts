// Known false friends per `<spoken language>__<speaker's own language>` (AGENTS.md 7.1 case 8).
// NEEDS HUMAN REVIEW: written by a coding agent from its own knowledge, not copied from any
// source. The patterns are collocations that show the misuse; without one the judge decides.
//
// In a pattern "~" stands for the form being matched, "(a|b)" for alternatives and "..." for up
// to six words.
import type { LanguagePairKey } from "../types.ts";

export interface FalseFriendData {
  forms: string[];
  /** What the speaker most likely meant. */
  expression: string;
  /** The word of the speaker's own language that misled them. */
  meaning: string;
  patterns: string[];
}

const PLAN_VERBS =
  "(travel|go|visit|move|buy|study|finish|start|send|deliver|launch|release|stay|change|hire|" +
  "learn|apply|present|continue|return|get|take|open|sell|join|leave|come|make)";
const TASKS =
  "(test|tests|testing|task|tasks|work|meeting|training|project|analysis|survey|migration|" +
  "deploy|payment|interview|event|review|installation|maintenance)";

export const FALSE_FRIENDS: Partial<Record<LanguagePairKey, FalseFriendData[]>> = {
  "en__pt-BR": [
    {
      forms: ["pretend", "pretends"],
      expression: "intend",
      meaning: "pretender",
      patterns: [`~ to ${PLAN_VERBS}`],
    },
    {
      forms: ["realize", "realise"],
      expression: "carry out",
      meaning: "realizar",
      patterns: [`~ (the|a|some|this|that|these|more) ${TASKS}`],
    },
    {
      forms: ["parents"],
      expression: "relatives",
      meaning: "parentes",
      patterns: [
        "~ ... (uncles|aunts|cousins|grandparents|nephews|nieces|in-laws)",
        "(uncles|aunts|cousins|nephews|nieces) ... ~",
        "(distant|other) ~",
      ],
    },
    {
      forms: ["library"],
      expression: "bookstore",
      meaning: "livraria",
      patterns: [
        "(bought|buy|buying|sold|sells) ... (at|in|from) (the|a) ~",
        "~ ... (bought|cost|price|sells)",
      ],
    },
    {
      forms: ["college"],
      expression: "colleague",
      meaning: "colega",
      patterns: ["(my|a|our) ~ (from|at) (work|the office|the team)"],
    },
    {
      forms: ["fabric"],
      expression: "factory",
      meaning: "fábrica",
      patterns: ["(work|works|worked|working) (at|in) (a|the) ~"],
    },
    {
      forms: ["support"],
      expression: "stand",
      meaning: "suportar",
      patterns: ["(can't|cannot|couldn't) ~ (this|that|the) (noise|heat|smell|pain)"],
    },
    {
      forms: ["assist"],
      expression: "watch",
      meaning: "assistir",
      patterns: ["~ (the|a) (movie|film|game|video|recording|series|match)"],
    },
    {
      forms: ["attend"],
      expression: "serve",
      meaning: "atender",
      patterns: ["~ (the|a) (phone|door)"],
    },
    {
      forms: ["apply"],
      expression: "invest",
      meaning: "aplicar",
      patterns: ["~ (my|our|the) money"],
    },
  ],
  "pt-BR__en": [
    {
      forms: ["apliquei", "aplicar", "aplicou"],
      expression: "me candidatei",
      meaning: "applied",
      patterns: ["~ (para|pra|a|na) (a|uma|essa|aquela)? (vaga|posição|bolsa|universidade)"],
    },
    {
      forms: ["puxar", "puxei"],
      expression: "enviar",
      meaning: "push",
      patterns: [
        "~ ... (código|branch|alterações|mudanças|commit|commits) ... (para|pra) (o|a)? (servidor|repositório|produção|remoto)",
      ],
    },
    {
      forms: ["excitado", "excitada"],
      expression: "animado",
      meaning: "excited",
      patterns: [
        "~ (para|pra|com) (a|o|essa|esse|esta|este)? (reunião|projeto|viagem|vaga|cliente|trabalho|lançamento|notícia)",
      ],
    },
    {
      forms: ["realizei", "realizamos"],
      expression: "percebi",
      meaning: "realized",
      patterns: ["~ que"],
    },
    {
      forms: ["assistir"],
      expression: "ajudar",
      meaning: "assist",
      patterns: ["(posso|vou|pode) (te|lhe) ~", "(posso|vou|pode) ~ (você|o cliente)"],
    },
    {
      forms: ["pretendi", "pretender"],
      expression: "fingir",
      meaning: "pretend",
      patterns: ["~ que (não|estava|era)"],
    },
    {
      forms: ["livraria"],
      expression: "biblioteca",
      meaning: "library",
      patterns: ["(pegar|peguei|devolver|devolvi) ... (na|da|para a) ~"],
    },
  ],
};
