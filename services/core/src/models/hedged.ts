// A ModelPort over one vendor and, optionally, a second one (AGENTS.md 10.3). The fallback is
// asked when the first is slow (the same text then goes to both vendors) or fails; the first
// valid answer wins and the other request is aborted. `deadlineMs` is a time budget from the
// call, not an instant: after it the answer is null.
import type { Card, ReportBody } from "@ignis/contracts";
import { BaseModel, type CardOptions } from "./base.ts";
import { createModelLog, type ModelLog } from "./log.ts";
import {
  type Completion,
  ModelStreamError,
  type Provider,
  type Reply,
  type Usage,
} from "./provider.ts";
import {
  explainCompletion,
  judgeCompletion,
  misreadCompletion,
  type Parsed,
  parseExplain,
  parseJudge,
  parseMisread,
  parseReport,
  parseSuggest,
  parseTerms,
  parseTranslate,
  practiceStream,
  reportCompletion,
  suggestCompletion,
  termsCompletion,
  translateCompletion,
} from "./tasks.ts";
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

export interface HedgedOptions extends CardOptions {
  primary: Provider;
  fallback?: Provider | null;
  log?: ModelLog;
  /** How long the primary has before the fallback is also asked; at most half the deadline. */
  hedgeAfterMs?: number;
  /** `suggest` has no deadline in the port. */
  suggestTimeoutMs?: number;
  /** Nor has `report`, which runs in the background after the stop. */
  reportTimeoutMs?: number;
  /** The longest wait for the next piece of a practice turn. */
  practiceIdleMs?: number;
}

// The judge's p95 target (16.3). Not measured: the bake-off sets it.
const HEDGE_AFTER_MS = 900;
const SUGGEST_TIMEOUT_MS = 5000;
const REPORT_TIMEOUT_MS = 60_000;
const PRACTICE_IDLE_MS = 10_000;

export class HedgedModel extends BaseModel {
  readonly #primary: Provider;
  readonly #fallback: Provider | null;
  readonly #log: ModelLog;
  readonly #hedgeAfterMs: number;
  readonly #suggestTimeoutMs: number;
  readonly #reportTimeoutMs: number;
  readonly #practiceIdleMs: number;

  constructor(options: HedgedOptions) {
    super(options);
    this.#primary = options.primary;
    this.#fallback = options.fallback ?? null;
    this.#log = options.log ?? createModelLog();
    this.#hedgeAfterMs = options.hedgeAfterMs ?? HEDGE_AFTER_MS;
    this.#suggestTimeoutMs = options.suggestTimeoutMs ?? SUGGEST_TIMEOUT_MS;
    this.#reportTimeoutMs = options.reportTimeoutMs ?? REPORT_TIMEOUT_MS;
    this.#practiceIdleMs = options.practiceIdleMs ?? PRACTICE_IDLE_MS;
  }

  async judge(req: JudgeRequest, deadlineMs: number): Promise<JudgeResult | null> {
    const request = judgeCompletion(req);
    const answer = await this.#race(request, parseJudge, deadlineMs, {
      segment_id: req.segment_id,
    });
    return answer?.value ?? null;
  }

  async explain(req: ExplainRequest, deadlineMs: number): Promise<Card | null> {
    const request = explainCompletion(req);
    const parse = (text: string) => parseExplain(text, req.expression);
    const answer = await this.#race(request, parse, deadlineMs, { segment_id: req.segment_id });
    return answer?.value ? this.card(req, answer.value) : null;
  }

  // With the judge's model, like translate: 10.3 decides them by one bake-off.
  async matchMisread(req: MisreadRequest, deadlineMs: number): Promise<MisreadResult | null> {
    const parse = (text: string) => parseMisread(text, req.candidates.length);
    const ids = { segment_id: req.segment_id };
    const answer = await this.#race(misreadCompletion(req), parse, deadlineMs, ids);
    return answer?.value ?? null;
  }

  async suggest(req: SuggestRequest): Promise<string | null> {
    const request = suggestCompletion(req);
    const budget = this.#suggestTimeoutMs;
    const answer = await this.#race(request, parseSuggest, budget, { segment_id: req.segment_id });
    return answer?.value ?? null;
  }

  // With the judge's model: 10.3 decides both by one bake-off.
  async translate(req: TranslateRequest, deadlineMs: number): Promise<string | null> {
    const ids = { segment_id: req.segment_id };
    const request = translateCompletion(req);
    const answer = await this.#race(request, parseTranslate, deadlineMs, ids);
    return answer?.value ?? null;
  }

  async report(req: ReportRequest): Promise<ReportBody | null> {
    const budget = this.#reportTimeoutMs;
    // Nobody is waiting: a second vendor is asked only if the first fails, never because it is slow.
    const answer = await this.#race(
      reportCompletion(req),
      (text) => parseReport(text, req),
      budget,
      { session_id: req.session_id },
      budget,
    );
    return answer?.value ?? null;
  }

  // In the background, like the report, and with its limits.
  async extractTerms(req: TermExtractionRequest): Promise<ExtractedTerm[] | null> {
    const budget = this.#reportTimeoutMs;
    const answer = await this.#race(termsCompletion(req), parseTerms, budget, {}, budget);
    return answer?.value ?? null;
  }

  // The primary only: a line already being spoken cannot be taken over by another vendor, and
  // there is no variable for a second practice model (AGENTS.md 14).
  async *practiceTurn(req: PracticeRequest, signal: AbortSignal): AsyncGenerator<string> {
    if (signal.aborted) return;
    const provider = this.#primary;
    const idle = new AbortController();
    const started = performance.now();
    let usage: Usage = {};
    let status: number | undefined;
    // Stays "lost" when the caller stops reading.
    let outcome = "lost";
    const stream = provider.stream?.(practiceStream(req), AbortSignal.any([signal, idle.signal]));
    try {
      if (!stream) throw new ModelStreamError("invalid_output");
      for (;;) {
        // The clock runs only while the vendor is awaited, not while the caller speaks.
        const timer = setTimeout(() => idle.abort(), this.#practiceIdleMs);
        let next: IteratorResult<string, Usage>;
        try {
          next = await stream.next();
        } finally {
          clearTimeout(timer);
        }
        if (signal.aborted) return;
        if (next.done) {
          usage = next.value;
          outcome = "ok";
          return;
        }
        yield next.value;
      }
    } catch (error) {
      if (signal.aborted) return;
      const failure = idle.signal.aborted
        ? new ModelStreamError("timeout")
        : error instanceof ModelStreamError
          ? error
          : new ModelStreamError("network_error");
      outcome = failure.failure;
      status = failure.status;
      throw failure;
    } finally {
      void stream?.return({}).catch(() => {});
      this.#log("model_result", {
        task: "practice",
        session_id: req.session_id,
        vendor: provider.vendor,
        model: provider.model,
        outcome: signal.aborted ? "aborted" : outcome,
        status,
        ms: Math.round(performance.now() - started),
        ...usage,
      });
    }
  }

  #race<T>(
    request: Completion,
    parse: (text: string) => Parsed<T>,
    deadlineMs: number,
    ids: { segment_id?: string; session_id?: string },
    hedgeAfterMs = Math.min(this.#hedgeAfterMs, deadlineMs / 2),
  ): Promise<Parsed<T>> {
    const { task } = request;
    const started = performance.now();
    const since = (at: number) => Math.round(performance.now() - at);
    if (!(deadlineMs > 0)) {
      this.#log("model_result", { task, ...ids, outcome: "timeout", ms: 0 });
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const running = new Set<AbortController>();
      let unused = this.#fallback;
      let done = false;

      const finish = (answer: Parsed<T>, outcome: string, winner?: Provider) => {
        if (done) return;
        done = true;
        clearTimeout(deadline);
        clearTimeout(hedge);
        // The reason becomes the outcome of the call that is cut short.
        for (const controller of running)
          controller.abort(outcome === "timeout" ? "timeout" : "lost");
        this.#log("model_result", {
          task,
          ...ids,
          outcome,
          ms: since(started),
          vendor: winner?.vendor,
          model: winner?.model,
        });
        resolve(answer);
      };

      const attempt = async (provider: Provider, role: "primary" | "fallback") => {
        const controller = new AbortController();
        running.add(controller);
        const at = performance.now();
        let reply: Reply | null = null;
        try {
          reply = await provider.complete(request, controller.signal);
        } catch {
          // Aborted, or a fault of ours; the error is not logged, as it could quote the text.
        }
        running.delete(controller);
        const answer = reply?.ok ? parse(reply.text) : null;
        let outcome = "ok";
        if (!answer) {
          if (controller.signal.aborted) outcome = String(controller.signal.reason);
          else if (!reply) outcome = "error";
          else outcome = reply.ok ? "invalid_output" : reply.failure;
        }
        this.#log("model_call", {
          task,
          ...ids,
          vendor: provider.vendor,
          model: provider.model,
          role,
          outcome,
          status: reply?.status,
          ms: since(at),
          ...reply?.usage,
        });
        if (done) return;
        if (answer) finish(answer, "ok", provider);
        else if (unused) askFallback();
        else if (running.size === 0) finish(null, "failed");
      };

      const askFallback = () => {
        const provider = unused;
        unused = null;
        if (provider && !done) void attempt(provider, "fallback");
      };

      const deadline = setTimeout(() => finish(null, "timeout"), deadlineMs);
      const hedge = setTimeout(askFallback, hedgeAfterMs);
      void attempt(this.#primary, "primary");
    });
  }
}
