// The scripted fake: answers written in advance, found by the sentence's text (segment ids are
// made at run time), with delays for slow-model demos and tests. For development and tests only.
// A sentence that is not in the script gets no intervention, no card and no suggestion.
//
// A script is an array, or a JSON file holding one:
//   [{ "text": "We should… we need to… make it later.",
//      "judge":   { "answer": { "intervene": true, "signal": "restarts", "owner": "speaker",
//                               "expression": "postpone", "language": "en", "confidence": 0.95 },
//                   "delay_ms": 400 },
//      "suggest": { "answer": "We need to postpone it." },
//      "explain": { "answer": { "meaning": "...", "plain": "..." } } }]
// `delay_ms` counts from the call. By default an answer later than the deadline is null, as with a real model. With "late": true
// it is returned anyway after its delay, so the caller can record a `late_drop` with its content.
import { readFileSync } from "node:fs";
import type { Card } from "@ignis/contracts";
import { BaseModel, type CardOptions } from "./base.ts";
import { NO_INTERVENTION } from "./tasks.ts";
import type { ExplainRequest, JudgeRequest, JudgeResult, SuggestRequest } from "./types.ts";

export interface Scripted<T> {
  answer: T;
  delay_ms?: number;
  late?: boolean;
}

export interface ScriptEntry {
  text: string;
  judge?: Scripted<Partial<JudgeResult> & { intervene: boolean }>;
  suggest?: Scripted<string | null>;
  explain?: Scripted<{ meaning: string; plain: string }>;
}

export type ScriptedCall =
  | { task: "judge"; request: JudgeRequest; deadlineMs: number }
  | { task: "explain"; request: ExplainRequest; deadlineMs: number }
  | { task: "suggest"; request: SuggestRequest };

export interface ScriptedOptions extends CardOptions {
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Case, spacing and punctuation do not matter, as recognisers differ in them. */
const key = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export class ScriptedModel extends BaseModel {
  /** Every call made, for tests. */
  readonly calls: ScriptedCall[] = [];
  readonly #entries: Map<string, ScriptEntry>;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(script: readonly ScriptEntry[] = [], options: ScriptedOptions = {}) {
    super(options);
    this.#entries = new Map(script.map((entry) => [key(entry.text), entry]));
    // One entry would silently replace another: use one model per case when texts repeat.
    if (this.#entries.size !== script.length)
      throw new Error("a model script has two entries with the same text");
    this.#sleep = options.sleep ?? wait;
  }

  static fromFile(path: string, options: ScriptedOptions = {}): ScriptedModel {
    const script: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!Array.isArray(script) || script.some((entry) => typeof entry?.text !== "string"))
      throw new Error("a model script is an array of entries, each with a text");
    return new ScriptedModel(script as ScriptEntry[], options);
  }

  async judge(req: JudgeRequest, deadlineMs: number): Promise<JudgeResult | null> {
    this.calls.push({ task: "judge", request: req, deadlineMs });
    const scripted = this.#entries.get(key(req.sentence.text))?.judge;
    if (!scripted) return { ...NO_INTERVENTION };
    const answer = await this.#answer(scripted, deadlineMs);
    return answer && { ...NO_INTERVENTION, ...answer };
  }

  async explain(req: ExplainRequest, deadlineMs: number): Promise<Card | null> {
    this.calls.push({ task: "explain", request: req, deadlineMs });
    const scripted = this.#entries.get(key(req.sentence.text))?.explain;
    const answer = scripted ? await this.#answer(scripted, deadlineMs) : null;
    return answer && this.card(req, answer);
  }

  async suggest(req: SuggestRequest): Promise<string | null> {
    this.calls.push({ task: "suggest", request: req });
    const scripted = this.#entries.get(key(req.text))?.suggest;
    return scripted ? this.#answer(scripted) : null;
  }

  async #answer<T>(scripted: Scripted<T>, deadlineMs = Number.POSITIVE_INFINITY) {
    const delay = scripted.delay_ms ?? 0;
    const missed = delay > deadlineMs && !scripted.late;
    if (delay > 0) await this.#sleep(missed ? deadlineMs : delay);
    return missed ? null : scripted.answer;
  }
}
