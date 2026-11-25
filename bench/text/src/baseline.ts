// The plain-prompt baseline (AGENTS.md 16.2): every item goes to the model with a plain prompt.
// No gate, no quiet rules, no `decide()`, no context pack: the model sees the last sentences, with
// speakers as S1, S2, and says who needs which word.
import { readFileSync } from "node:fs";
import type { Completion, JsonSchema } from "../../../services/core/src/models/provider.ts";
import type { Case, TalkLine } from "./cases.ts";
import type { Shown } from "./score.ts";

const PROMPT = readFileSync(new URL("../prompts/baseline.v1.md", import.meta.url), "utf8").trim();

const nullable = { anyOf: [{ type: "string" }, { type: "null" }] };

const SCHEMA: JsonSchema = {
  type: "object",
  properties: { intervene: { type: "boolean" }, person: nullable, expression: nullable },
  required: ["intervene", "person", "expression"],
  additionalProperties: false,
};

export interface Sentence {
  /** The user id, or null when the speaker is not identified. */
  speaker: string | null;
  text: string;
  language: string;
}

export interface BaselineItem {
  completion: Completion;
  /** Speaker label sent to the model, back to the user id. */
  people: Map<string, string | null>;
}

export function baselineItem(previous: Sentence[], sentence: Sentence): BaselineItem {
  const labels = new Map<string | null, string>();
  const people = new Map<string, string | null>();
  const said = ({ speaker, language, text }: Sentence) => {
    const label = labels.get(speaker) ?? `S${labels.size + 1}`;
    labels.set(speaker, label);
    people.set(label, speaker);
    return { speaker: label, language, text };
  };
  const input = { previous: previous.slice(-6).map(said), sentence: said(sentence) };
  return {
    // `task` only names the schema for a vendor; the prompt is the baseline's own.
    completion: {
      task: "judge",
      instructions: PROMPT,
      context: "",
      input: JSON.stringify(input),
      schema: SCHEMA,
    },
    people,
  };
}

export const caseBaseline = (row: Case): BaselineItem =>
  baselineItem(row.history, { speaker: row.speaker, text: row.text, language: row.language });

export const talkBaseline = (talk: TalkLine[]): BaselineItem[] =>
  talk.map((row, i) => baselineItem(talk.slice(0, i), row));

/** `undefined`: not a valid answer. `null`: no card. */
export function parseBaseline(raw: string, item: BaselineItem): Shown | null | undefined {
  let answer: { intervene?: unknown; person?: unknown; expression?: unknown };
  try {
    answer = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof answer?.intervene !== "boolean") return undefined;
  if (!answer.intervene) return null;
  if (typeof answer.expression !== "string" || !answer.expression.trim()) return undefined;
  const user = typeof answer.person === "string" ? item.people.get(answer.person) : null;
  return {
    signal: null,
    targets: user ? [user] : [],
    language: null,
    expression: answer.expression.trim(),
  };
}
