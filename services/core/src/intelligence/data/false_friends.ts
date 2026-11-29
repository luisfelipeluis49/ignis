// Known false friends per `<spoken language>__<speaker's own language>` (AGENTS.md 7.1 case 8).
// Reviewed 2026-11-28 (#19); originally written by a coding agent.
// The patterns are collocations that show the misuse; without one the judge decides.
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
      forms: ["assist"],
      expression: "attend",
      meaning: "assistir",
      patterns: [
        "~ (the|a|this|that|our) (meeting|call|class|lecture|presentation|session|workshop|conference|webinar)",
      ],
    },
    {
      forms: ["attend"],
      expression: "answer",
      meaning: "atender",
      patterns: ["~ (the|a) (phone|door)"],
    },
    {
      forms: ["apply"],
      expression: "invest",
      meaning: "aplicar",
      patterns: ["~ (my|our|the) money"],
    },
    {
      forms: ["resume", "resumed", "resuming"],
      expression: "summarize",
      meaning: "resumir",
      patterns: ["~ (the|this|that|our) (document|report|points|email|proposal|article)"],
    },
    {
      forms: ["compromise", "compromises"],
      expression: "appointment",
      meaning: "compromisso",
      patterns: [
        "(have|had|got) (a|another|some) ~ (at|today|tomorrow)",
        "(have|had|got) (a|another|some) ~ on (monday|tuesday|wednesday|thursday|friday|saturday|sunday)",
        "(have|had|got) (a|another|some) ~ (this|next) (week|morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday)",
      ],
    },
    {
      forms: ["sensible"],
      expression: "sensitive",
      meaning: "sensível",
      patterns: ["~ (data|information|topic|subject|issue|matter|details|info)"],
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
      forms: ["excitado", "excitada", "excitados", "excitadas"],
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
      forms: ["pretendi", "pretender", "pretende", "pretendendo"],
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
  "en__es-419": [
    {
      forms: ["actually"],
      expression: "currently",
      meaning: "actualmente",
      patterns: ["~ (we|i|they) (use|work|are|have|live|run|support|handle)"],
    },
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
      meaning: "parientes",
      patterns: [
        "~ ... (uncles|aunts|cousins|grandparents|nephews|nieces|in-laws)",
        "(uncles|aunts|cousins|nephews|nieces) ... ~",
        "(distant|other) ~",
      ],
    },
    {
      forms: ["library"],
      expression: "bookstore",
      meaning: "librería",
      patterns: [
        "(bought|buy|buying|sold|sells) ... (at|in|from) (the|a) ~",
        "~ ... (bought|cost|price|sells)",
      ],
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
      meaning: "soportar",
      patterns: ["(can't|cannot|couldn't) ~ (this|that|the) (noise|heat|smell|pain)"],
    },
    {
      forms: ["assist"],
      expression: "attend",
      meaning: "asistir",
      patterns: [
        "~ (the|a|this|that|our) (meeting|call|class|lecture|presentation|session|workshop|conference|webinar)",
      ],
    },
    {
      forms: ["attend"],
      expression: "answer",
      meaning: "atender",
      patterns: ["~ (the|a) (phone|door|client|customer)"],
    },
    {
      forms: ["resume", "resumed", "resuming"],
      expression: "summarize",
      meaning: "resumir",
      patterns: ["~ (the|this|that|our) (document|report|points|email|proposal|article)"],
    },
    {
      forms: ["compromise", "compromises"],
      expression: "commitment",
      meaning: "compromiso",
      patterns: [
        "(have|had|got) (a|another|some) ~ (at|today|tomorrow)",
        "(have|had|got) (a|another|some) ~ on (monday|tuesday|wednesday|thursday|friday|saturday|sunday)",
      ],
    },
    {
      forms: ["sensible"],
      expression: "sensitive",
      meaning: "sensible",
      patterns: ["~ (data|information|topic|subject|issue|matter|details|info)"],
    },
    {
      forms: ["embarrassed"],
      expression: "pregnant",
      meaning: "embarazada",
      patterns: ["(she|i'm|wife|sister) ... ~ (with|months)"],
    },
    {
      forms: ["exit"],
      expression: "success",
      meaning: "éxito",
      patterns: [
        "(great|big|huge|complete) ~",
        "~ (in|with) (the|this|our) (project|launch|meeting)",
      ],
    },
    {
      forms: ["discussion"],
      expression: "argument",
      meaning: "discusión",
      patterns: ["(had|got into) (a|an) (big|heated|bad) ~"],
    },
    {
      forms: ["carpet"],
      expression: "folder",
      meaning: "carpeta",
      patterns: ["(in|inside|open|create|put) ... (the|this|that|shared) ~"],
    },
    {
      forms: ["record"],
      expression: "remember",
      meaning: "recordar",
      patterns: ["(i|we) don't ~ (the|that|this|when|where)"],
    },
    {
      forms: ["success"],
      expression: "event",
      meaning: "suceso",
      patterns: ["(this|that|recent|news) ~ (happened|took place)"],
    },
    {
      forms: ["eventually"],
      expression: "occasionally",
      meaning: "eventualmente",
      patterns: ["(happens|occurs|meet) ~"],
    },
  ],
  "es-419__en": [
    {
      forms: ["aplicar", "apliqué", "aplicó"],
      expression: "postularme",
      meaning: "applied",
      patterns: ["~ (para|a|en) (el|la|un|una|este|esta)? (puesto|vacante|trabajo|beca)"],
    },
    {
      forms: ["realicé", "realizamos"],
      expression: "me di cuenta",
      meaning: "realized",
      patterns: ["~ que"],
    },
    {
      forms: ["asistir"],
      expression: "ayudar",
      meaning: "assist",
      patterns: ["(puedo|voy a|puede) ~ (al|a la|con) (cliente|usuario|equipo)"],
    },
    {
      forms: ["pretender", "pretendí", "pretende"],
      expression: "fingir",
      meaning: "pretend",
      patterns: ["~ que (no|estaba|era)"],
    },
    {
      forms: ["librería"],
      expression: "biblioteca",
      meaning: "library",
      patterns: ["(sacar|pedir|devolver) ... (en|de) la ~"],
    },
    {
      forms: ["soportar"],
      expression: "apoyar",
      meaning: "support",
      patterns: ["~ (la|el|esta|esa) (iniciativa|propuesta|decisión|campaña)"],
    },
    {
      forms: ["recordar"],
      expression: "grabar",
      meaning: "record",
      patterns: ["~ (la|el) (reunión|audio|video|llamada)"],
    },
  ],
};
