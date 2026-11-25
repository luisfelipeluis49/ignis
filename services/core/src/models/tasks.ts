// What each task sends and what counts as a valid answer. The prompts are the versioned files in
// ../intelligence/prompts/. An answer is checked here even when a vendor promised the schema.
import { readFileSync } from "node:fs";
import type { Language } from "@ignis/contracts";
import type { JudgeSignal } from "../intelligence/types.ts";
import type { Completion, JsonSchema, Task } from "./provider.ts";
import type { ExplainRequest, JudgeRequest, JudgeResult, SuggestRequest } from "./types.ts";

export const PROMPT_VERSIONS: Record<Task, number> = { judge: 1, explain: 1, suggest: 1 };

function prompt(task: Task): string {
  const file = `../intelligence/prompts/${task}.v${PROMPT_VERSIONS[task]}.md`;
  return readFileSync(new URL(file, import.meta.url), "utf8").trim();
}

const PROMPTS: Record<Task, string> = {
  judge: prompt("judge"),
  explain: prompt("explain"),
  suggest: prompt("suggest"),
};

// Records, so that a value added to one of these types is a type error here.
const SIGNALS = Object.keys({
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

const LANGUAGES = Object.keys({
  en: 0,
  "pt-BR": 0,
  "es-419": 0,
} satisfies Record<Language, 0>) as Language[];

const OWNERS = ["speaker", "listeners"] as const;

const text = { type: "string" };
const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });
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
    confidence: { type: "number" },
  }),
  explain: object({ meaning: text, plain: text }),
  suggest: object({ sentence: nullable(text) }),
};

const completion = (task: Task, input: unknown, context = ""): Completion => ({
  task,
  instructions: PROMPTS[task],
  context,
  input: JSON.stringify(input),
  schema: SCHEMAS[task],
});

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * No ids of ours go to a vendor: speaker labels (which may be user ids) become S1, S2 and the
 * segment id is left out. The context is written in a fixed order so that it can be cached.
 */
export function judgeCompletion(req: JudgeRequest): Completion {
  const labels = new Map<string, string>();
  const said = (sentence: JudgeRequest["sentence"]) => {
    const label = labels.get(sentence.speaker_label) ?? `S${labels.size + 1}`;
    labels.set(sentence.speaker_label, label);
    return { speaker: label, language: sentence.language, text: sentence.text };
  };
  // At most the six sentences before (7.2).
  const previous = req.previous.slice(-6).map(said);
  const sentence = said(req.sentence);
  const terms = req.context.terms
    .map(({ surface, language, kind, meaning }) => ({ surface, language, kind, meaning }))
    .sort((a, b) => order(`${a.language} ${a.surface}`, `${b.language} ${b.surface}`));
  const context = JSON.stringify({
    meeting_languages: [...req.context.languages].sort(),
    company_terms: terms,
  });
  const speaker = req.speaker && {
    native_language: req.speaker.native_language,
    learning_language: req.speaker.learning_language,
  };
  return completion("judge", { reason: req.reason, speaker, previous, sentence }, context);
}

export function explainCompletion(req: ExplainRequest): Completion {
  return completion("explain", {
    expression: req.expression,
    listener_native_language: req.listener_native_language,
    glossary_meaning: req.glossary_meaning,
    sentence: { language: req.sentence.language, text: req.sentence.text },
  });
}

export function suggestCompletion(req: SuggestRequest): Completion {
  return completion("suggest", {
    language: req.language,
    expression: req.expression,
    meaning: req.meaning,
    text: req.text,
  });
}

/** A valid answer; the wrapper tells "the answer is nothing" apart from "no valid answer". */
export type Parsed<T> = { value: T } | null;

function json(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const filled = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const member = <T extends string>(allowed: readonly T[], value: unknown): T | null =>
  allowed.find((entry) => entry === value) ?? null;

export const NO_INTERVENTION: Readonly<JudgeResult> = {
  intervene: false,
  signal: null,
  owner: null,
  expression: null,
  meaning: null,
  language: null,
  plain: null,
  confidence: 0,
};

export function parseJudge(raw: string): Parsed<JudgeResult> {
  const answer = json(raw);
  if (!answer || typeof answer.intervene !== "boolean") return null;
  const { confidence } = answer;
  if (typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1)) return null;
  if (!answer.intervene) return { value: { ...NO_INTERVENTION, confidence } };
  const signal = member(SIGNALS, answer.signal);
  const owner = member(OWNERS, answer.owner);
  const expression = filled(answer.expression);
  const language = member(LANGUAGES, answer.language);
  if (!signal || !owner || !expression || !language) return null;
  return {
    value: {
      intervene: true,
      signal,
      owner,
      expression,
      meaning: filled(answer.meaning),
      language,
      plain: filled(answer.plain),
      confidence,
    },
  };
}

export function parseExplain(raw: string): Parsed<{ meaning: string; plain: string }> {
  const answer = json(raw);
  const meaning = filled(answer?.meaning);
  const plain = filled(answer?.plain);
  return meaning && plain ? { value: { meaning, plain } } : null;
}

export function parseSuggest(raw: string): Parsed<string | null> {
  const answer = json(raw);
  if (!answer) return null;
  if (answer.sentence === null) return { value: null };
  const sentence = filled(answer.sentence);
  return sentence ? { value: sentence } : null;
}
