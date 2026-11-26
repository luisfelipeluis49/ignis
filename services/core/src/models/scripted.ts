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
//      "misread": { "answer": { "match": 0, "confidence": 0.9 } },
//      "translate": { "answer": "Precisamos adiar." },
//      "explain": { "answer": { "expression": "...", "said": "...", "meaning": "...",
//                               "plain": "..." } },
//      "report":  { "answer": { "better": "...", "mistakes": [{ "kind": "grammar",
//                               "topic": "verb_tense", "why": "..." }],
//                               "went_well": ["..."], "focus_next": "..." } } }]
// A report is put together from the entries of the request's sentences; if none has `report`,
// the model "did not answer" (null). No mistakes means that sentence was looked at and is right.
// A practice turn is the `practice` answer of the entry whose text is the learner's last
// sentence; the opening and the feedback are looked up as "practice:opening" and
// "practice:feedback". Without an entry it says a canned line, so that a practice can be run with
// no script. It comes word by word.
// `delay_ms` counts from the call. By default an answer later than the deadline is null, as with a real model. With "late": true
// it is returned anyway after its delay, so the caller can record a `late_drop` with its content.
import { readFileSync } from "node:fs";
import type { Card, ReportBody, ReportMistake } from "@ignis/contracts";
import { BaseModel, type CardOptions } from "./base.ts";
import { NO_INTERVENTION, parseReport } from "./tasks.ts";
import type {
  ExplainRequest,
  ExtractedTerm,
  JudgeRequest,
  JudgeResult,
  MisreadRequest,
  MisreadResult,
  PracticeRequest,
  ReportRequest,
  SuggestRequest,
  TermExtractionRequest,
  TranslateRequest,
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
  translate?: Scripted<string | null>;
  /** With `expression` and `said` when the request asks the model to find one. */
  explain?: Scripted<{ expression?: string; said?: string; meaning: string; plain: string }>;
  report?: Scripted<ScriptedCorrection>;
  /** Without it a sentence uses no catalogue entry. */
  misread?: Scripted<MisreadResult>;
  practice?: { answer: string; delay_ms?: number };
  /** Terms found in a message with this text. */
  terms?: ExtractedTerm[];
}

export type ScriptedCall =
  | { task: "judge"; request: JudgeRequest; deadlineMs: number }
  | { task: "explain"; request: ExplainRequest; deadlineMs: number }
  | { task: "misread"; request: MisreadRequest; deadlineMs: number }
  | { task: "suggest"; request: SuggestRequest }
  | { task: "translate"; request: TranslateRequest; deadlineMs: number }
  | { task: "report"; request: ReportRequest }
  | { task: "terms"; request: TermExtractionRequest }
  | { task: "practice"; request: PracticeRequest };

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

function canned(req: PracticeRequest): string {
  if (req.phase === "feedback") {
    const unused = req.targets
      .map((target) => target.expression)
      .filter((expression) => !req.said_targets.includes(expression));
    const next = unused.map((word) => ` Next time you could try "${word}".`).join("");
    return `Nice work today. You kept the conversation going.${next}`;
  }
  if (req.history.length) return "I see. Can you tell me a bit more about that?";
  return `Hi, it's ${req.scene.person_name}. How is your work going today?`;
}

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
    // As with a real model: nothing when asked to find and the script names no expression.
    if (!answer || (req.expression === null && !answer.expression)) return null;
    return this.card(req, answer);
  }

  async matchMisread(req: MisreadRequest, deadlineMs: number): Promise<MisreadResult | null> {
    this.calls.push({ task: "misread", request: req, deadlineMs });
    const scripted = this.#entries.get(key(req.sentence.text))?.misread;
    return scripted ? this.#answer(scripted, deadlineMs) : { match: null, confidence: 1 };
  }

  async suggest(req: SuggestRequest): Promise<string | null> {
    this.calls.push({ task: "suggest", request: req });
    const scripted = this.#entries.get(key(req.text))?.suggest;
    return scripted ? this.#answer(scripted) : null;
  }

  async translate(req: TranslateRequest, deadlineMs: number): Promise<string | null> {
    this.calls.push({ task: "translate", request: req, deadlineMs });
    const scripted = this.#entries.get(key(req.text))?.translate;
    return scripted ? this.#answer(scripted, deadlineMs) : null;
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

  async extractTerms(req: TermExtractionRequest): Promise<ExtractedTerm[] | null> {
    this.calls.push({ task: "terms", request: req });
    return req.messages.flatMap((message) => this.#entries.get(key(message))?.terms ?? []);
  }

  async *practiceTurn(req: PracticeRequest, signal: AbortSignal): AsyncGenerator<string> {
    this.calls.push({ task: "practice", request: structuredClone(req) });
    const heard = req.history.findLast((line) => line.role === "learner")?.text;
    const at =
      req.phase === "feedback"
        ? "practice:feedback"
        : req.history.length
          ? (heard ?? "")
          : "practice:opening";
    const scripted = this.#entries.get(key(at))?.practice;
    if (scripted?.delay_ms) await this.#sleep(scripted.delay_ms);
    for (const piece of (scripted?.answer ?? canned(req)).split(/(?<= )/)) {
      if (signal.aborted) return;
      yield piece;
    }
  }

  async #answer<T>(scripted: Scripted<T>, deadlineMs = Number.POSITIVE_INFINITY) {
    const delay = scripted.delay_ms ?? 0;
    const missed = delay > deadlineMs && !scripted.late;
    if (delay > 0) await this.#sleep(missed ? deadlineMs : delay);
    return missed ? null : scripted.answer;
  }
}
