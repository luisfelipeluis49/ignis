// Idempotent demo data seeder for live/demo environments (18 active seats with realistic usage).
// Never used in unit/integration tests that expect only the 3 minimal seedDev users.
import type {
  Language,
  LearningState,
  MistakeKind,
  MistakeTopic,
  ReportBody,
  Role,
  Signal,
} from "@ignis/contracts";
import pg from "pg";
import { devId } from "../dev/ids.ts";
import { words } from "../intelligence/text.ts";
import { DEV_REGION } from "../region.ts";
import type { DevSeedOptions } from "./operator.ts";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;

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

interface DemoTerm {
  surface: string;
  language: Language;
  kind: "acronym" | "product" | "client" | "jargon" | "idiom" | "used_as_is";
  meaning: string;
  plain: string;
  uses: number;
}

const DEMO_TERMS: readonly DemoTerm[] = [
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

interface DemoExpression {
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

const MISTAKE_TEMPLATES: readonly {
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

const expressionKey = (expression: string): string => words(expression).join(" ");

function expressionsFor(language: Language): readonly DemoExpression[] {
  if (language === "es-419") return ES_EXPRESSIONS;
  if (language === "pt-BR") return PT_EXPRESSIONS;
  return EN_EXPRESSIONS;
}

/** Build a contract-valid ReportBody for a member's meeting session. */
export function buildDemoReportBody(
  member: DemoMember,
  weekOffset: number,
  slot: number,
  segmentId: string,
  memberIdx = 0,
): ReportBody {
  const pool = expressionsFor(member.learning_language);
  const cohortPool = memberIdx % 2 === 0 ? [0, 1, 2] : [3, 4];
  const primaryIdx = cohortPool[(weekOffset + slot) % cohortPool.length] as number;
  const secondaryIdx = cohortPool[(weekOffset + slot + 1) % cohortPool.length] as number;
  const primaryMistake = MISTAKE_TEMPLATES[primaryIdx] as (typeof MISTAKE_TEMPLATES)[number];
  const secondaryMistake = MISTAKE_TEMPLATES[secondaryIdx] as (typeof MISTAKE_TEMPLATES)[number];
  const exprBase = (memberIdx % 2) * 4;
  const wordA = pool[exprBase + (slot % 4)] as DemoExpression;
  const wordB = pool[exprBase + ((slot + 1) % 4)] as DemoExpression;

  return {
    my_sentences: [
      {
        segment_id: segmentId,
        text: primaryMistake.said,
        better: primaryMistake.better,
        topic: primaryMistake.topic,
      },
    ],
    mistakes: [
      { ...primaryMistake, count: 1 },
      { ...secondaryMistake, count: 1 },
    ],
    words_needed: [
      { expression: wordA.expression, meaning: wordA.meaning, times: 2 },
      { expression: wordB.expression, meaning: wordB.meaning, times: 1 },
    ],
    went_well: [
      `Clear pacing during ${member.team} status updates.`,
      "Checked assumptions promptly instead of rushing past blockers.",
    ],
    focus_next: `Reuse "${wordA.expression}" naturally in your next ${member.team} sync.`,
  };
}

function utcMondayMs(atMs: number): number {
  const day = Math.floor(atMs / DAY_MS);
  return (day - ((day + 3) % 7)) * DAY_MS;
}

interface MeetingWindow {
  key: string;
  weekOffset: number;
  slot: number;
  startedAt: Date;
  endedAt: Date;
  languagePair: string;
}

function buildMeetingWindows(now: Date): MeetingWindow[] {
  const anchorMonday = utcMondayMs(now.getTime() - DAY_MS);
  const currentMonday = utcMondayMs(now.getTime());
  const windows: MeetingWindow[] = [];

  for (let weekOffset = 4; weekOffset >= 1; weekOffset--) {
    const monday = anchorMonday - weekOffset * 7 * DAY_MS;
    const slots = weekOffset <= 2 ? 4 : 3;
    for (let slot = 0; slot < slots; slot++) {
      const startMs = monday + (slot + 1) * DAY_MS + 14 * HOUR_MS;
      windows.push({
        key: `w${weekOffset}_s${slot}`,
        weekOffset,
        slot,
        startedAt: new Date(startMs),
        endedAt: new Date(startMs + 45 * MIN_MS),
        languagePair: slot % 2 === 0 ? "es-419/en" : "pt-BR/en",
      });
    }
  }

  // Keep current-week meetings strictly inside [currentMonday, now - 1m) even early on Monday UTC.
  const elapsed = now.getTime() - currentMonday;
  const currentStarts =
    elapsed >= 52 * HOUR_MS
      ? [now.getTime() - 48 * HOUR_MS, now.getTime() - 24 * HOUR_MS, now.getTime() - 4 * HOUR_MS]
      : [
          currentMonday + Math.floor(Math.max(elapsed - 10 * MIN_MS, 3 * MIN_MS) * 0.2),
          currentMonday + Math.floor(Math.max(elapsed - 10 * MIN_MS, 3 * MIN_MS) * 0.5),
          currentMonday + Math.floor(Math.max(elapsed - 10 * MIN_MS, 3 * MIN_MS) * 0.8),
        ];

  for (let slot = 0; slot < currentStarts.length; slot++) {
    const startMs = currentStarts[slot] as number;
    const duration = Math.min(
      40 * MIN_MS,
      Math.max(MIN_MS, Math.floor((now.getTime() - startMs) * 0.4)),
    );
    windows.push({
      key: `w0_s${slot}`,
      weekOffset: 0,
      slot,
      startedAt: new Date(startMs),
      endedAt: new Date(Math.min(startMs + duration, now.getTime() - 30_000)),
      languagePair: slot % 2 === 0 ? "es-419/en" : "pt-BR/en",
    });
  }

  return windows;
}

interface SeedStateHistory {
  expression: DemoExpression;
  state: LearningState;
  history: { learning_state: LearningState; at: string }[];
}

function buildLearningCards(member: DemoMember, now: Date, memberIdx: number): SeedStateHistory[] {
  const pool = expressionsFor(member.learning_language);
  const anchorMonday = utcMondayMs(now.getTime() - DAY_MS);
  const currentMonday = utcMondayMs(now.getTime());
  const elapsed = Math.max(now.getTime() - currentMonday, 10 * MIN_MS);
  const curAt = (fraction: number) =>
    new Date(
      Math.min(currentMonday + Math.floor(elapsed * fraction), now.getTime() - 20_000),
    ).toISOString();

  const cards: SeedStateHistory[] = [];
  const weekStepOffsets = [6 * HOUR_MS, 28 * HOUR_MS, 52 * HOUR_MS, 76 * HOUR_MS];
  const allStates: readonly LearningState[] = [
    "DISCOVERED",
    "ASSISTED",
    "REINFORCED",
    "USED_INDEPENDENTLY",
  ];

  // D-086 requires BETWEEN 3 AND (seats - 2) users per state in each ended week. Cohort 0..8
  // (9 users across W4..W1 where seats are 14..18) advances historical ended-week cards; cohort
  // 9..17 advances in the current week so every seat still holds active cards.
  if (memberIdx < 9) {
    for (let w = 4; w >= 1; w--) {
      if (w > member.joined_weeks_ago) continue;
      const monday = anchorMonday - w * 7 * DAY_MS;
      const expr = pool[4 - w] as DemoExpression;
      cards.push({
        expression: expr,
        state: "USED_INDEPENDENTLY",
        history: allStates.map((learning_state, i) => ({
          learning_state,
          at: new Date(monday + (weekStepOffsets[i] as number)).toISOString(),
        })),
      });
    }

    const w1Monday = anchorMonday - 7 * DAY_MS;
    cards.push(
      {
        expression: pool[4] as DemoExpression,
        state: "USED_INDEPENDENTLY",
        history: [
          { learning_state: "DISCOVERED", at: new Date(w1Monday + 10 * HOUR_MS).toISOString() },
          { learning_state: "ASSISTED", at: new Date(w1Monday + 34 * HOUR_MS).toISOString() },
          { learning_state: "REINFORCED", at: new Date(w1Monday + 58 * HOUR_MS).toISOString() },
          { learning_state: "USED_INDEPENDENTLY", at: curAt(0.3) },
        ],
      },
      {
        expression: pool[5] as DemoExpression,
        state: "REINFORCED",
        history: [
          { learning_state: "DISCOVERED", at: new Date(w1Monday + 12 * HOUR_MS).toISOString() },
          { learning_state: "ASSISTED", at: new Date(w1Monday + 36 * HOUR_MS).toISOString() },
          { learning_state: "REINFORCED", at: curAt(0.55) },
        ],
      },
      {
        expression: pool[6] as DemoExpression,
        state: "ASSISTED",
        history: [
          { learning_state: "DISCOVERED", at: new Date(w1Monday + 14 * HOUR_MS).toISOString() },
          { learning_state: "ASSISTED", at: curAt(0.75) },
        ],
      },
      {
        expression: pool[7] as DemoExpression,
        state: "DISCOVERED",
        history: [{ learning_state: "DISCOVERED", at: curAt(0.9) }],
      },
    );
  } else {
    cards.push(
      {
        expression: pool[4] as DemoExpression,
        state: "USED_INDEPENDENTLY",
        history: [
          { learning_state: "DISCOVERED", at: curAt(0.1) },
          { learning_state: "ASSISTED", at: curAt(0.25) },
          { learning_state: "REINFORCED", at: curAt(0.4) },
          { learning_state: "USED_INDEPENDENTLY", at: curAt(0.55) },
        ],
      },
      {
        expression: pool[5] as DemoExpression,
        state: "REINFORCED",
        history: [
          { learning_state: "DISCOVERED", at: curAt(0.2) },
          { learning_state: "ASSISTED", at: curAt(0.45) },
          { learning_state: "REINFORCED", at: curAt(0.7) },
        ],
      },
      {
        expression: pool[6] as DemoExpression,
        state: "ASSISTED",
        history: [
          { learning_state: "DISCOVERED", at: curAt(0.35) },
          { learning_state: "ASSISTED", at: curAt(0.8) },
        ],
      },
      {
        expression: pool[7] as DemoExpression,
        state: "DISCOVERED",
        history: [{ learning_state: "DISCOVERED", at: curAt(0.92) }],
      },
    );
  }

  return cards;
}

/**
 * Populates `cmp_dev` with 18 active seats and realistic historical/current usage across
 * meetings, reports, word moments, interventions, glossary terms, and weekly company insights.
 */
export async function seedDemoData(
  databaseUrl: string,
  region = DEV_REGION,
  options: DevSeedOptions & { now?: Date } = {},
): Promise<void> {
  const company = devId("cmp_dev");
  const adminEmail = options.adminEmail?.trim().toLowerCase() || "demo_ana@ycombinator.com";
  const adminNative: Language = options.adminNativeLanguage ?? "es-419";
  const adminDomain = adminEmail.split("@")[1];
  const domains = [
    ...new Set(["dev.invalid", "ycombinator.com", ...(adminDomain ? [adminDomain] : [])]),
  ];
  const now = options.now ?? new Date();
  const meetings = buildMeetingWindows(now);

  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    // 1. Reset prior cmp_dev activity when running as superuser so updated demo cohorts
    //    replace stale rows cleanly, then upsert company and 18 active seats as ignis_owner.
    await client.query("BEGIN");
    const roleCheck = await client.query<{ rolsuper: boolean }>(
      "SELECT rolsuper FROM pg_roles WHERE rolname = current_user",
    );
    if (roleCheck.rows[0]?.rolsuper) {
      for (const table of [
        "feedback",
        "word_moments",
        "learning_events",
        "interventions",
        "conversation_reports",
        "utterances",
        "practice_scenes",
        "listener_help_usage",
        "sessions",
        "meetings",
        "insight_weeks",
      ]) {
        await client.query(`DELETE FROM ${table} WHERE company_id = $1`, [company]);
      }
    }
    await client.query("SET LOCAL ROLE ignis_owner");
    await client.query(
      `INSERT INTO companies (id, name, plan, region, email_domains)
       VALUES ($1, 'Development', 'enterprise', $2, $3::text[])
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, plan = excluded.plan,
         region = excluded.region, email_domains = excluded.email_domains`,
      [company, region, domains],
    );
    for (const member of DEMO_MEMBERS) {
      const email = member.key === "usr_ana" ? adminEmail : member.email;
      const nativeLanguage = member.key === "usr_ana" ? adminNative : member.native_language;
      await client.query(
        `INSERT INTO users (company_id, id, email, display_name, native_language,
           learning_language, role, team, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')
         ON CONFLICT (id) DO UPDATE SET email = excluded.email,
           display_name = excluded.display_name, native_language = excluded.native_language,
           learning_language = excluded.learning_language, role = excluded.role,
           team = excluded.team, status = 'active'`,
        [
          company,
          devId(member.key),
          email,
          member.display_name,
          nativeLanguage,
          member.learning_language,
          member.role,
          member.team,
        ],
      );
    }
    await client.query("DELETE FROM insight_weeks WHERE company_id = $1", [company]);
    await client.query("COMMIT");

    // 2. As admin via ignis_app: seed company glossary terms and shared meeting records.
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE ignis_app");
    await client.query("SELECT set_config('app.company_id', $1, true)", [company]);
    await client.query("SELECT set_config('app.user_id', $1, true)", [devId("usr_ana")]);

    for (const term of DEMO_TERMS) {
      const termId = devId(`term_demo_${term.surface.toLowerCase()}`);
      const senseId = devId(`sense_demo_${term.surface.toLowerCase()}`);
      await client.query(
        `INSERT INTO terms (company_id, id, surface, normalized, language, kind, source, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'admin', 'approved')
         ON CONFLICT DO NOTHING`,
        [company, termId, term.surface, words(term.surface).join(" "), term.language, term.kind],
      );
      await client.query(
        `INSERT INTO term_senses (company_id, id, term_id, meaning, meaning_language, plain, source)
         SELECT $1, $2, t.id, $3, 'en', $4, 'admin'
           FROM terms t WHERE t.company_id = $1 AND t.id = $5
            AND NOT EXISTS (SELECT 1 FROM term_senses s WHERE s.company_id = $1 AND s.id = $2)`,
        [company, senseId, term.meaning, term.plain, termId],
      );
      await client.query(
        `INSERT INTO term_usage (company_id, term_id, uses)
         SELECT $1, t.id, $2 FROM terms t WHERE t.company_id = $1 AND t.id = $3
         ON CONFLICT (company_id, term_id) DO NOTHING`,
        [company, term.uses, termId],
      );
    }

    for (const m of meetings) {
      await client.query(
        `INSERT INTO meetings (company_id, id, calendar_event_id, profile, language_pair,
           started_at, ended_at)
         VALUES ($1, $2, $3, 'team', $4, $5, $6)
         ON CONFLICT DO NOTHING`,
        [
          company,
          devId(`mtg_demo_${m.key}`),
          `cal-demo-${m.key}`,
          m.languagePair,
          m.startedAt.toISOString(),
          m.endedAt.toISOString(),
        ],
      );
    }
    await client.query("COMMIT");

    // 3. Per-user scoped transactions for all 18 seats.
    for (let memberIdx = 0; memberIdx < DEMO_MEMBERS.length; memberIdx++) {
      const member = DEMO_MEMBERS[memberIdx] as DemoMember;
      const userId = devId(member.key);
      const memberPool = expressionsFor(member.learning_language);

      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE ignis_app");
      await client.query("SELECT set_config('app.company_id', $1, true)", [company]);
      await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);

      const activeMeetings = meetings.filter(
        (m) => m.weekOffset === 0 || m.weekOffset <= member.joined_weeks_ago,
      );

      for (const m of activeMeetings) {
        const meetingId = devId(`mtg_demo_${m.key}`);
        const sessionId = devId(`ses_demo_${member.key}_${m.key}`);
        const uttId = devId(`utt_demo_${member.key}_${m.key}`);
        const endedIso = m.endedAt.toISOString();
        const expiresIso = new Date(m.endedAt.getTime() + 60 * DAY_MS).toISOString();
        const month = `${m.startedAt.toISOString().slice(0, 7)}-01`;
        const exprIdx = (memberIdx % 2) * 4 + (m.slot % 4);
        const expr = memberPool[exprIdx] as DemoExpression;
        const term = DEMO_TERMS[exprIdx] as DemoTerm;

        await client.query(
          `INSERT INTO sessions (company_id, id, meeting_id, user_id, mode, started_at,
             ended_at, stop_reason)
           VALUES ($1, $2, $3, $4, 'meeting', $5, $6, 'ended')
           ON CONFLICT DO NOTHING`,
          [company, sessionId, meetingId, userId, m.startedAt.toISOString(), endedIso],
        );

        await client.query(
          `INSERT INTO listener_help_usage (company_id, user_id, month, meeting_id, seconds)
           VALUES ($1, $2, $3::date, $4, $5)
           ON CONFLICT (company_id, user_id, month, meeting_id) DO NOTHING`,
          [company, userId, month, meetingId, 1800 + ((memberIdx * 120 + m.slot * 300) % 2400)],
        );

        await client.query(
          `INSERT INTO utterances (company_id, id, session_id, meeting_id, user_id, mode,
             speaker_label, text, language, started_at, ended_at, asr_confidence, expires_at)
           VALUES ($1, $2, $3, $4, $5, 'meeting', 'You', $6, $7, $8, $9, 0.94, $10)
           ON CONFLICT DO NOTHING`,
          [
            company,
            uttId,
            sessionId,
            meetingId,
            userId,
            expr.heard,
            member.learning_language,
            new Date(m.startedAt.getTime() + 5 * MIN_MS).toISOString(),
            endedIso,
            expiresIso,
          ],
        );

        await client.query(
          `INSERT INTO interventions (company_id, id, session_id, segment_id, kind, signal,
             target_user_id, expression, meaning, plain, language, tier, latency_ms, shown,
             created_at, expires_at)
           VALUES ($1, $2, $3, $4, 'word_hint', $5, $6, $7, $8, NULL, $9, 1, $10, true, $11, $12)
           ON CONFLICT DO NOTHING`,
          [
            company,
            devId(`int_hint_${member.key}_${m.key}`),
            sessionId,
            uttId,
            expr.signal,
            userId,
            expr.expression,
            expr.meaning,
            member.learning_language,
            440 + ((memberIdx * 23 + m.slot * 41) % 380),
            endedIso,
            expiresIso,
          ],
        );

        await client.query(
          `INSERT INTO interventions (company_id, id, session_id, segment_id, kind, signal,
             target_user_id, expression, meaning, plain, language, tier, latency_ms, shown,
             created_at, expires_at)
           VALUES ($1, $2, $3, $4, 'listener_explain', 'term', $5, $6, $7, $8, $9, 1, $10, true,
             $11, $12)
           ON CONFLICT DO NOTHING`,
          [
            company,
            devId(`int_term_${member.key}_${m.key}`),
            sessionId,
            uttId,
            userId,
            term.surface,
            term.meaning,
            term.plain,
            term.language,
            390 + ((memberIdx * 19 + m.slot * 37) % 320),
            endedIso,
            expiresIso,
          ],
        );

        await client.query(
          `INSERT INTO word_moments (company_id, id, user_id, session_id, segment_id,
             expression, expression_key, meaning, language, signal, heard, at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           ON CONFLICT (company_id, user_id, language, expression_key, segment_id) DO NOTHING`,
          [
            company,
            devId(`wm_demo_${member.key}_${m.key}`),
            userId,
            sessionId,
            uttId,
            expr.expression,
            expressionKey(expr.expression),
            expr.meaning,
            member.learning_language,
            expr.signal,
            expr.heard,
            endedIso,
          ],
        );

        const reportBody = buildDemoReportBody(member, m.weekOffset, m.slot, uttId, memberIdx);
        await client.query(
          `INSERT INTO conversation_reports (company_id, id, user_id, session_id, body, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (company_id, user_id, session_id) DO NOTHING`,
          [
            company,
            devId(`rep_demo_${member.key}_${m.key}`),
            userId,
            sessionId,
            JSON.stringify(reportBody),
            new Date(m.endedAt.getTime() + MIN_MS).toISOString(),
          ],
        );
      }

      // Seed a few recent practice sessions/scenes for the first 8 members.
      if (memberIdx < 8) {
        const practiceAt = new Date(
          Math.max(utcMondayMs(now.getTime()) + MIN_MS, now.getTime() - (memberIdx + 2) * HOUR_MS),
        );
        const practiceEnded = new Date(
          Math.min(practiceAt.getTime() + 5 * MIN_MS, now.getTime() - 15_000),
        );
        const pSession = devId(`ses_demo_prac_${member.key}`);
        await client.query(
          `INSERT INTO sessions (company_id, id, meeting_id, user_id, mode, started_at,
             ended_at, stop_reason)
           VALUES ($1, $2, NULL, $3, 'practice', $4, $5, 'ended')
           ON CONFLICT DO NOTHING`,
          [company, pSession, userId, practiceAt.toISOString(), practiceEnded.toISOString()],
        );
        await client.query(
          `INSERT INTO practice_scenes (company_id, id, user_id, session_id, language,
             person_name, person_role, topic_id, targets, created_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, 'Jordan', 'Engineering Lead', 'sprint-review', $6, $7, $8)
           ON CONFLICT (company_id, user_id, session_id) DO NOTHING`,
          [
            company,
            devId(`scene_demo_${member.key}`),
            userId,
            pSession,
            member.learning_language,
            JSON.stringify([memberPool[4]?.expression ?? "trade-off"]),
            practiceEnded.toISOString(),
            new Date(practiceEnded.getTime() + 25 * DAY_MS).toISOString(),
          ],
        );
      }

      for (const card of buildLearningCards(member, now, memberIdx)) {
        const lastAt = card.history[card.history.length - 1]?.at ?? now.toISOString();
        await client.query(
          `INSERT INTO learning_events (company_id, id, user_id, expression, expression_key,
             language, meaning, first_signal, learning_state, state_history, last_moment_at,
             created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $11)
           ON CONFLICT (company_id, user_id, language, expression_key) DO NOTHING`,
          [
            company,
            devId(`le_demo_${member.key}_${expressionKey(card.expression.expression)}`),
            userId,
            card.expression.expression,
            expressionKey(card.expression.expression),
            member.learning_language,
            card.expression.meaning,
            card.expression.signal,
            card.state,
            JSON.stringify(card.history),
            lastAt,
            card.history[0]?.at ?? lastAt,
          ],
        );
      }

      await client.query("COMMIT");
    }

    // 4. Freeze weekly company insights as admin via ignis_app.
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE ignis_app");
    await client.query("SELECT set_config('app.company_id', $1, true)", [company]);
    await client.query("SELECT set_config('app.user_id', $1, true)", [devId("usr_ana")]);
    await client.query("SELECT ignis_freeze_insights($1)", [company]);
    await client.query("COMMIT");
  } finally {
    await client.end();
  }
}
