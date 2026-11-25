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
//      "explain": { "answer": { "meaning": "...", "plain": "..." } },
//      "report":  { "answer": { "better": "...", "mistakes": [{ "kind": "grammar",
//                               "topic": "verb_tense", "why": "..." }],
//                               "went_well": ["..."], "focus_next": "..." } } }]
// A report is put together from the entries of the request's sentences; if none has `report`,
// the model "did not answer" (null). No mistakes means that sentence was looked at and is right.
// `delay_ms` counts from the call. By default an answer later than the deadline is null, as with a real model. With "late": true
// it is returned anyway after its delay, so the caller can record a `late_drop` with its content.
import { readFileSync } from "node:fs";
import type { Card, ReportBody, ReportMistake } from "@ignis/contracts";
import { BaseModel, type CardOptions } from "./base.ts";
import { NO_INTERVENTION, parseReport } from "./tasks.ts";
import type {
  ExplainRequest,
  JudgeRequest,
  JudgeResult,
  ReportRequest,
  SuggestRequest,
} from "./types.ts";

export interface ScriptedCorrection {
  better?: string;
  mistakes?: Pick<ReportMistake, "kind" | "topic" | "why">[];
  went_well?: string[];
  focus_next?: string;
}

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
  report?: Scripted<ScriptedCorrection>;
}

export type ScriptedCall =
  | { task: "judge"; request: JudgeRequest; deadlineMs: number }
  | { task: "explain"; request: ExplainRequest; deadlineMs: number }
  | { task: "suggest"; request: SuggestRequest }
  | { task: "report"; request: ReportRequest };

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

  async report(req: ReportRequest): Promise<ReportBody | null> {
    this.calls.push({ task: "report", request: req });
    const found = req.sentences.flatMap((sentence, index) => {
      const scripted = this.#entries.get(key(sentence.text))?.report;
      return scripted ? [{ n: index + 1, ...scripted }] : [];
    });
    if (!found.length) return null;
    const delay = Math.max(...found.map((f) => f.delay_ms ?? 0));
    if (delay > 0) await this.#sleep(delay);
    const answer = {
      corrections: found.flatMap(({ n, answer: { better, mistakes = [] } }) =>
        mistakes.length ? [{ n, better, mistakes }] : [],
      ),
      went_well: found.flatMap((f) => f.answer.went_well ?? []),
      focus_next: found.map((f) => f.answer.focus_next).find(Boolean) ?? "",
    };
    return parseReport(JSON.stringify(answer), req)?.value ?? null;
  }

  async #answer<T>(scripted: Scripted<T>, deadlineMs = Number.POSITIVE_INFINITY) {
    const delay = scripted.delay_ms ?? 0;
    const missed = delay > deadlineMs && !scripted.late;
    if (delay > 0) await this.#sleep(missed ? deadlineMs : delay);
    return missed ? null : scripted.answer;
  }
}
