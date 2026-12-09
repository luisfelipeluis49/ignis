// Static demo fixtures for cmp_dev (18 seats, company glossary terms, and sample phrases).
import type { Language, MistakeKind, MistakeTopic, Role, Signal } from "@ignis/contracts";

export interface DemoMember {
  key: string;
  email: string;
  display_name: string;
  native_language: Language;
  learning_language: Language;
  role: Role;
  team: string;
  /** First ended week offset (4..1) this seat was active; all seats are active in week 1 & current. */
  joined_weeks_ago: 1 | 2 | 3 | 4;
}

export const DEMO_MEMBERS: readonly DemoMember[] = [
  {
    key: "usr_ana",
    email: "demo_ana@ycombinator.com",
    display_name: "Ana Morales",
    native_language: "es-419",
    learning_language: "en",
    role: "admin",
    team: "Engineering",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_ben",
    email: "ben.silva@ycombinator.com",
    display_name: "Ben Silva",
    native_language: "pt-BR",
    learning_language: "en",
    role: "admin",
    team: "Engineering",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_e2e",
    email: "elena.rojas@ycombinator.com",
    display_name: "Elena Rojas",
    native_language: "es-419",
    learning_language: "en",
    role: "member",
    team: "Product",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_04",
    email: "mateo.gomez@ycombinator.com",
    display_name: "Mateo Gómez",
    native_language: "es-419",
    learning_language: "en",
    role: "member",
    team: "Engineering",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_05",
    email: "camila.santos@ycombinator.com",
    display_name: "Camila Santos",
    native_language: "pt-BR",
    learning_language: "en",
    role: "member",
    team: "Delivery",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_06",
    email: "diego.herrera@ycombinator.com",
    display_name: "Diego Herrera",
    native_language: "es-419",
    learning_language: "en",
    role: "member",
    team: "Sales",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_07",
    email: "hannah.clark@ycombinator.com",
    display_name: "Hannah Clark",
    native_language: "en",
    learning_language: "es-419",
    role: "member",
    team: "Product",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_08",
    email: "lucas.oliveira@ycombinator.com",
    display_name: "Lucas Oliveira",
    native_language: "pt-BR",
    learning_language: "en",
    role: "member",
    team: "Engineering",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_09",
    email: "sofia.castro@ycombinator.com",
    display_name: "Sofía Castro",
    native_language: "es-419",
    learning_language: "en",
    role: "member",
    team: "Delivery",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_10",
    email: "rafael.costa@ycombinator.com",
    display_name: "Rafael Costa",
    native_language: "pt-BR",
    learning_language: "en",
    role: "member",
    team: "Engineering",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_11",
    email: "valentina.ruiz@ycombinator.com",
    display_name: "Valentina Ruiz",
    native_language: "es-419",
    learning_language: "en",
    role: "member",
    team: "Sales",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_12",
    email: "gabriel.almeida@ycombinator.com",
    display_name: "Gabriel Almeida",
    native_language: "pt-BR",
    learning_language: "en",
    role: "member",
    team: "Product",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_13",
    email: "jordan.lee@ycombinator.com",
    display_name: "Jordan Lee",
    native_language: "en",
    learning_language: "pt-BR",
    role: "member",
    team: "Sales",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_14",
    email: "mariana.diaz@ycombinator.com",
    display_name: "Mariana Díaz",
    native_language: "es-419",
    learning_language: "en",
    role: "member",
    team: "Delivery",
    joined_weeks_ago: 4,
  },
  {
    key: "usr_demo_15",
    email: "thiago.ferreira@ycombinator.com",
    display_name: "Thiago Ferreira",
    native_language: "pt-BR",
    learning_language: "en",
    role: "member",
    team: "Engineering",
    joined_weeks_ago: 3,
  },
  {
    key: "usr_demo_16",
    email: "paula.mendoza@ycombinator.com",
    display_name: "Paula Mendoza",
    native_language: "es-419",
    learning_language: "en",
    role: "member",
    team: "Product",
    joined_weeks_ago: 2,
  },
  {
    key: "usr_demo_17",
    email: "bruno.rocha@ycombinator.com",
    display_name: "Bruno Rocha",
    native_language: "pt-BR",
    learning_language: "en",
    role: "member",
    team: "Delivery",
    joined_weeks_ago: 2,
  },
  {
    key: "usr_demo_18",
    email: "carolina.vargas@ycombinator.com",
    display_name: "Carolina Vargas",
    native_language: "es-419",
    learning_language: "en",
    role: "member",
    team: "Sales",
    joined_weeks_ago: 1,
  },
];

export interface DemoTerm {
  surface: string;
  language: Language;
  kind: "acronym" | "product" | "client" | "jargon" | "idiom" | "used_as_is";
  meaning: string;
  plain: string;
  uses: number;
}

export const DEMO_TERMS: readonly DemoTerm[] = [
  {
    surface: "SLO",
    language: "en",
    kind: "acronym",
    meaning: "Service level objective for reliability and latency targets",
    plain: "target uptime and response speed",
    uses: 34,
  },
  {
    surface: "QBR",
    language: "en",
    kind: "acronym",
    meaning: "Quarterly business review with client leadership",
    plain: "quarterly check-in with the client",
    uses: 29,
  },
  {
    surface: "ARR",
    language: "en",
    kind: "acronym",
    meaning: "Annual recurring revenue across active customer contracts",
    plain: "yearly subscription revenue",
    uses: 26,
  },
  {
    surface: "NRR",
    language: "en",
    kind: "acronym",
    meaning: "Net revenue retention from existing customer cohorts",
    plain: "revenue kept and grown from existing clients",
    uses: 21,
  },
  {
    surface: "PRB",
    language: "en",
    kind: "acronym",
    meaning: "Production readiness review before customer rollout",
    plain: "final launch checklist",
    uses: 18,
  },
  {
    surface: "DRI",
    language: "en",
    kind: "acronym",
    meaning: "Directly responsible individual owning a decision or milestone",
    plain: "single owner responsible for delivery",
    uses: 25,
  },
  {
    surface: "RFC",
    language: "en",
    kind: "acronym",
    meaning: "Architecture proposal shared for team review before building",
    plain: "written technical proposal",
    uses: 19,
  },
  {
    surface: "LTV",
    language: "en",
    kind: "acronym",
    meaning: "Projected net revenue over a customer relationship",
    plain: "total value of a customer over time",
    uses: 14,
  },
];

export interface DemoExpression {
  expression: string;
  meaning: string;
  signal: Signal;
  heard: string;
}

const EN_EXPRESSIONS: readonly DemoExpression[] = [
  {
    expression: "bottleneck",
    meaning: "stage in a process that slows down the rest of the team",
    signal: "code_switch",
    heard: "The API review became a cuello de botella before release.",
  },
  {
    expression: "push back",
    meaning: "raise a polite objection or propose a different timeline",
    signal: "talks_around",
    heard: "Should we push back on adding three extra integrations this sprint?",
  },
  {
    expression: "scope creep",
    meaning: "unplanned requirements added after delivery work began",
    signal: "says_unknown",
    heard: "Let us flag scope creep early so the Friday deadline holds.",
  },
  {
    expression: "deliverable",
    meaning: "concrete artifact or outcome committed for a milestone",
    signal: "code_switch",
    heard: "What is the main entregable due before the client check-in?",
  },
  {
    expression: "trade-off",
    meaning: "balancing competing technical or schedule constraints",
    signal: "trails_off",
    heard: "There is a trade-off between caching this query and shipping today.",
  },
  {
    expression: "on the same page",
    meaning: "sharing the same understanding before taking action",
    signal: "idiom",
    heard: "Quick recap so engineering and sales are on the same page.",
  },
  {
    expression: "ballpark",
    meaning: "rough estimate given before detailed scoping",
    signal: "idiom",
    heard: "Can you share a ballpark timeline for the migration?",
  },
  {
    expression: "bandwidth",
    meaning: "available time and focus to take on additional work",
    signal: "term",
    heard: "I do not have bandwidth to own the second rollout this week.",
  },
];

const ES_EXPRESSIONS: readonly DemoExpression[] = [
  {
    expression: "cuello de botella",
    meaning: "stage in a process that slows down the rest of the team",
    signal: "term",
    heard: "Queremos resolver el cuello de botella antes del viernes.",
  },
  {
    expression: "dar seguimiento",
    meaning: "follow up with an owner after a meeting",
    signal: "idiom",
    heard: "Voy a dar seguimiento con el equipo de infraestructura.",
  },
  {
    expression: "alcance",
    meaning: "agreed boundaries and deliverables of a project",
    signal: "says_unknown",
    heard: "Definamos bien el alcance antes de estimar.",
  },
  {
    expression: "entregable",
    meaning: "concrete artifact committed for a milestone",
    signal: "term",
    heard: "El entregable principal queda listo el jueves.",
  },
  {
    expression: "compromiso",
    meaning: "commitment or balanced trade-off agreed by the team",
    signal: "false_friend",
    heard: "Busquemos un compromiso entre latencia y costo.",
  },
  {
    expression: "estar alineados",
    meaning: "share the same understanding before acting",
    signal: "idiom",
    heard: "Confirmemos que estamos alineados con el cliente.",
  },
  {
    expression: "estimado inicial",
    meaning: "rough estimate shared before full scoping",
    signal: "talks_around",
    heard: "Solo necesito un estimado inicial para la reunión.",
  },
  {
    expression: "disponibilidad",
    meaning: "available time and capacity to take on work",
    signal: "term",
    heard: "Reviso mi disponibilidad para la revisión de mañana.",
  },
];

const PT_EXPRESSIONS: readonly DemoExpression[] = [
  {
    expression: "gargalo",
    meaning: "stage in a process that slows down the rest of the team",
    signal: "term",
    heard: "Precisamos destravar esse gargalo antes da entrega.",
  },
  {
    expression: "dar retorno",
    meaning: "follow up with an update after reviewing",
    signal: "idiom",
    heard: "Vou dar retorno ao cliente até o fim do dia.",
  },
  {
    expression: "escopo",
    meaning: "agreed boundaries and deliverables of a project",
    signal: "says_unknown",
    heard: "Vamos fechar o escopo antes de abrir novos chamados.",
  },
  {
    expression: "entregável",
    meaning: "concrete artifact committed for a milestone",
    signal: "term",
    heard: "Qual é o principal entregável desta semana?",
  },
  {
    expression: "contrapartida",
    meaning: "trade-off or balancing condition in an agreement",
    signal: "talks_around",
    heard: "Qual é a contrapartida de antecipar o lançamento?",
  },
  {
    expression: "alinhados",
    meaning: "sharing the same understanding before taking action",
    signal: "idiom",
    heard: "Estamos alinhados sobre os próximos passos?",
  },
  {
    expression: "estimativa inicial",
    meaning: "rough estimate shared before full scoping",
    signal: "talks_around",
    heard: "Pode compartilhar uma estimativa inicial para o trimestre?",
  },
  {
    expression: "disponibilidade",
    meaning: "available time and capacity to take on work",
    signal: "term",
    heard: "Vou checar minha disponibilidade para ajudar na migração.",
  },
];

export const MISTAKE_TEMPLATES: readonly {
  kind: MistakeKind;
  topic: MistakeTopic;
  said: string;
  better: string;
  why: string;
}[] = [
  {
    kind: "false_friend",
    topic: "false_friend",
    said: "We need to pretend the client deadline holds.",
    better: "We expect to keep the client deadline on track.",
    why: "'Pretend' means make-believe in English, not intend or expect.",
  },
  {
    kind: "grammar",
    topic: "prepositions",
    said: "It depends of the latency budget for QBR.",
    better: "It depends on the latency budget for the QBR.",
    why: "'Depend' takes 'on' in English.",
  },
  {
    kind: "grammar",
    topic: "articles",
    said: "Let us schedule deployment review tomorrow morning.",
    better: "Let us schedule a deployment review tomorrow morning.",
    why: "Singular countable nouns like 'review' need an article or determiner.",
  },
  {
    kind: "grammar",
    topic: "verb_tense",
    said: "We work on this migration since last Monday.",
    better: "We have been working on this migration since last Monday.",
    why: "Actions continuing from a past point into the present use present perfect continuous.",
  },
  {
    kind: "word_choice",
    topic: "word_choice",
    said: "I will pass you the updated architecture document later.",
    better: "I will send over the updated architecture document later.",
    why: "'Send over' or 'share' sounds natural for files in English meetings.",
  },
];

/** Returns sample demo expressions tailored to the learner's target language. */
export function expressionsFor(language: Language): readonly DemoExpression[] {
  if (language === "es-419") return ES_EXPRESSIONS;
  if (language === "pt-BR") return PT_EXPRESSIONS;
  return EN_EXPRESSIONS;
}
