// Versioned prompt loaders, allowed enum tuples, and JSON schemas for model tasks.
import { readFileSync } from "node:fs";
import type { Language, MistakeKind, MistakeTopic, TermKind } from "@ignis/contracts";
import type { JudgeSignal } from "../intelligence/types.ts";
import type { JsonSchema, Task } from "./provider.ts";

export const PROMPT_VERSIONS: Record<Task, number> = {
  judge: 2,
  explain: 2,
  suggest: 1,
  translate: 1,
  report: 1,
  terms: 1,
  misread: 1,
};

function prompt(task: Task | "practice", version = PROMPT_VERSIONS[task as Task]): string {
  const file = `../intelligence/prompts/${task}.v${version}.md`;
  return readFileSync(new URL(file, import.meta.url), "utf8").trim();
}

export const PROMPTS: Record<Task, string> = {
  judge: prompt("judge"),
  explain: prompt("explain"),
  suggest: prompt("suggest"),
  translate: prompt("translate"),
  report: prompt("report"),
  terms: prompt("terms"),
  misread: prompt("misread"),
};

export const PRACTICE_PROMPT_VERSION = 2;
export const PRACTICE_PROMPT = prompt("practice", PRACTICE_PROMPT_VERSION);

// Records, so that a value added to one of these types is a type error here.
export const SIGNALS = Object.keys({
  code_switch: 0,
  says_unknown: 0,
  trails_off: 0,
  talks_around: 0,
  restarts: 0,
  false_friend: 0,
  not_understood: 0,
  idiom: 0,
  term: 0,
  misread_risk: 0,
} satisfies Record<JudgeSignal, 0>) as JudgeSignal[];

export const LANGUAGES = Object.keys({
  en: 0,
  "pt-BR": 0,
  "es-419": 0,
} satisfies Record<Language, 0>) as Language[];

export const OWNERS = ["speaker", "listeners"] as const;

export const KINDS = Object.keys({
  grammar: 0,
  word_choice: 0,
  false_friend: 0,
} satisfies Record<MistakeKind, 0>) as MistakeKind[];

export const TOPICS = Object.keys({
  verb_tense: 0,
  verb_form: 0,
  agreement: 0,
  articles: 0,
  prepositions: 0,
  pronouns: 0,
  plurals: 0,
  word_order: 0,
  word_choice: 0,
  false_friend: 0,
  other: 0,
} satisfies Record<MistakeTopic, 0>) as MistakeTopic[];

export const TERM_KIND_VALUES = Object.keys({
  acronym: 0,
  product: 0,
  client: 0,
  jargon: 0,
  idiom: 0,
  used_as_is: 0,
} satisfies Record<TermKind, 0>) as TermKind[];

const text = { type: "string" };
const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });
const arrayOf = (items: object) => ({ type: "array", items });
const oneOf = (values: readonly string[]) => ({ type: "string", enum: [...values] });

function object(properties: Record<string, unknown>): JsonSchema {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

// `intervene` stays first (7.2). Every property is required, which also keeps the order.
export const SCHEMAS: Record<Task, JsonSchema> = {
  judge: object({
    intervene: { type: "boolean" },
    signal: nullable(oneOf(SIGNALS)),
    owner: nullable(oneOf(OWNERS)),
    expression: nullable(text),
    meaning: nullable(text),
    language: nullable(oneOf(LANGUAGES)),
    plain: nullable(text),
    candidates: nullable(arrayOf(object({ expression: text, meaning: text }))),
    confidence: { type: "number" },
  }),
  explain: object({
    expression: nullable(text),
    said: nullable(text),
    meaning: nullable(text),
    plain: nullable(text),
  }),
  suggest: object({ sentence: nullable(text) }),
  translate: object({ translation: nullable(text) }),
  report: object({
    corrections: arrayOf(
      object({
        n: { type: "integer" },
        better: text,
        mistakes: arrayOf(object({ kind: oneOf(KINDS), topic: oneOf(TOPICS), why: text })),
      }),
    ),
    went_well: arrayOf(text),
    focus_next: text,
  }),
  misread: object({
    match: nullable({ type: "integer" }),
    confidence: { type: "number" },
  }),
  terms: object({
    terms: arrayOf(
      object({
        surface: text,
        language: oneOf(LANGUAGES),
        kind: oneOf(TERM_KIND_VALUES),
        meaning: text,
        meaning_language: oneOf(LANGUAGES),
        plain: nullable(text),
      }),
    ),
  }),
};
