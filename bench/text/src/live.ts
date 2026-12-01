// The bake-off (AGENTS.md 10.3): the same items through each model, as Ignis's judge and as the
// plain-prompt baseline. Every call goes through the backend's vendor adapters.
import { HedgedModel } from "../../../services/core/src/models/hedged.ts";
import {
  type Completion,
  MAX_OUTPUT_TOKENS,
  type Provider,
  type Reply,
  type Usage,
} from "../../../services/core/src/models/provider.ts";
import { judgeCompletion } from "../../../services/core/src/models/tasks.ts";
import type { JudgeResult } from "../../../services/core/src/models/types.ts";
import { type BaselineItem, caseBaseline, parseBaseline, talkBaseline } from "./baseline.ts";
import { type Case, forModels, SPLITS, type Split, type TalkLine } from "./cases.ts";
import type { Price } from "./pricing.ts";
import { type Judge, replayCase, replayTalk } from "./replay.ts";
import { type Pair, pairOf, type Shown } from "./score.ts";

export interface Items {
  cases: Record<Split, Case[]>;
  talk: TalkLine[];
}

/** What a model is given: the scripted-only cases are left out. */
export const modelItems = (cases: Record<Split, Case[]>, talk: TalkLine[]): Items => ({
  cases: { visible: forModels(cases.visible), heldout: forModels(cases.heldout) },
  talk,
});

export type Mode = "ignis" | "baseline";

/** Long enough to see how late a slow model is; `decide()` then records it as `late_drop`. */
const CALL_TIMEOUT_MS = 10_000;

export const DEFAULT_DELAY_MS = 0;
export const DEFAULT_MAX_RETRIES = 3;
export const DEFAULT_BASE_BACKOFF_MS = 1000;
export const DEFAULT_MAX_BACKOFF_MS = 16_000;

export interface LiveOptions {
  /** Pause in ms between consecutive requests (default 0). */
  delayMs?: number;
  /** Maximum retry attempts on transient failures per request (default 3). */
  maxRetries?: number;
  /** Base backoff delay in ms before exponential scaling (default 1000). */
  baseBackoffMs?: number;
  /** Maximum backoff delay in ms for any retry sleep (default 16000). */
  maxBackoffMs?: number;
  /** Sleep implementation, injectable for deterministic tests. */
  sleep?: (ms: number) => Promise<void>;
}

const PERMANENT_HTTP_STATUSES = new Set([400, 401, 403, 404, 422]);
const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504, 529]);
const PERMANENT_FAILURES = new Set(["refused", "truncated", "invalid_output", "invalid_schema"]);
const RETRYABLE_FAILURES = new Set(["network_error", "rate_limited", "overloaded"]);
const RETRYABLE_NETWORK_CODES = new Set([
  "econnreset",
  "econnrefused",
  "etimedout",
  "enotfound",
  "ehostunreach",
  "eai_again",
  "epipe",
  "econnaborted",
  "err_network",
]);
const PERMANENT_MESSAGE_PATTERN =
  /\b(400|401|403|404|422)\b|invalid[_\s-]?schema|invalid[_\s-]?json|refus/i;
const TRANSIENT_MESSAGE_PATTERN =
  /\b(429|500|502|503|504|529)\b|rate[_\s-]?limit(?:ed)?|too many requests|overloaded|network[_\s-]?error|fetch failed|socket hang up|econnreset|etimedout|econnrefused/i;

function isRetryableReply(reply: Reply): boolean {
  // An ok reply that reached retry inspection failed JSON/schema parsing: never retry.
  if (reply.ok) return false;
  const { status } = reply;
  if (status !== undefined) {
    if (RETRYABLE_HTTP_STATUSES.has(status)) return true;
    if (PERMANENT_HTTP_STATUSES.has(status) || (status >= 400 && status < 500)) return false;
  }
  const failure = (reply.failure as string).toLowerCase();
  if (PERMANENT_FAILURES.has(failure)) return false;
  return RETRYABLE_FAILURES.has(failure);
}

function isRetryableError(error: unknown): boolean {
  if (error === null || typeof error !== "object") {
    return (
      typeof error === "string" &&
      !PERMANENT_MESSAGE_PATTERN.test(error) &&
      TRANSIENT_MESSAGE_PATTERN.test(error)
    );
  }
  const obj = error as Record<string, unknown>;
  const status =
    typeof obj.status === "number"
      ? obj.status
      : typeof obj.statusCode === "number"
        ? obj.statusCode
        : undefined;
  if (status !== undefined) {
    if (RETRYABLE_HTTP_STATUSES.has(status)) return true;
    if (PERMANENT_HTTP_STATUSES.has(status) || (status >= 400 && status < 500)) return false;
  }
  const failure = typeof obj.failure === "string" ? obj.failure.toLowerCase() : "";
  if (PERMANENT_FAILURES.has(failure)) return false;
  if (RETRYABLE_FAILURES.has(failure)) return true;

  const code = typeof obj.code === "string" ? obj.code.toLowerCase() : "";
  if (RETRYABLE_NETWORK_CODES.has(code)) return true;

  const name = error instanceof Error ? error.name.toLowerCase() : "";
  if (name === "syntaxerror") return false;

  const message = error instanceof Error ? error.message : "";
  if (PERMANENT_MESSAGE_PATTERN.test(message)) return false;
  return TRANSIENT_MESSAGE_PATTERN.test(`${code} ${failure} ${message}`);
}

function backoffDelayMs(attempt: number, baseMs: number, maxMs: number): number {
  const ceiling = Math.min(maxMs, baseMs * 2 ** attempt);
  // Bounded +0-25% jitter keeps retry intervals monotonically increasing while preventing bursts.
  return Math.min(maxMs, Math.round(ceiling * (1 + Math.random() * 0.25)));
}

interface ResolvedLiveOptions {
  delayMs: number;
  maxRetries: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  sleep: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function resolveOptions(options: LiveOptions): ResolvedLiveOptions {
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
  const maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
  return {
    delayMs: Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : DEFAULT_DELAY_MS,
    maxRetries: Number.isInteger(maxRetries) && maxRetries >= 0 ? maxRetries : DEFAULT_MAX_RETRIES,
    baseBackoffMs:
      Number.isFinite(baseBackoffMs) && baseBackoffMs >= 0
        ? baseBackoffMs
        : DEFAULT_BASE_BACKOFF_MS,
    maxBackoffMs:
      Number.isFinite(maxBackoffMs) && maxBackoffMs >= 0 ? maxBackoffMs : DEFAULT_MAX_BACKOFF_MS,
    sleep: options.sleep ?? defaultSleep,
  };
}

/** Every request a run would send, to price it before it starts. */
export async function plannedCalls(mode: Mode, items: Items): Promise<Completion[]> {
  const all = SPLITS.flatMap((split) => items.cases[split]);
  if (mode === "baseline")
    return [...all.map(caseBaseline), ...talkBaseline(items.talk)].map((item) => item.completion);
  const calls: Completion[] = [];
  // Which items escalate, and what they send, does not depend on what the model answers.
  const record: Judge = async (request) => {
    calls.push(judgeCompletion(request));
    return { result: null, ms: 0 };
  };
  for (const row of all) await replayCase(row, record);
  await replayTalk(items.talk, record);
  return calls;
}

/**
 * An upper estimate: three characters to a token plus the vendor's own framing, the input at full
 * price plus a quarter for cache writes, and every answer as long as the adapters allow.
 */
export function estimateUsd(calls: Completion[], price: Price): number {
  let usd = 0;
  for (const { instructions, context, input, schema } of calls) {
    const characters = instructions.length + context.length + input.length;
    const tokens = Math.ceil((characters + JSON.stringify(schema).length) / 3) + 200;
    usd += tokens * price.input * 1.25 + MAX_OUTPUT_TOKENS * price.output;
  }
  return usd / 1_000_000;
}

export interface LiveRun {
  mode: Mode;
  model: string;
  pairs: Record<Split, Pair[]>;
  talkCards: number;
  calls: number;
  /** No valid answer: error, refusal, truncation, invalid output or timeout. */
  failed: number;
  /** Retry attempts performed on transient failures across all calls. */
  retries: number;
  /** Cards that arrived after the deadline (Ignis only: the baseline has none). */
  late: number;
  /** Wall-clock time of each answered call, to the complete answer. */
  ms: number[];
  /** From the tokens the vendor reported; cached input counted at full price. */
  usd: number;
  /** Calls the vendor reported no tokens for (their cost is not in `usd`). */
  unmetered: number;
}

interface AttemptOutcome<T> {
  value: T | undefined;
  ms: number;
  reply: Reply | undefined;
  error: unknown;
  timedOut: boolean;
}

function meterUsage(run: LiveRun, price: Price, usage: Usage | undefined, countUnmetered: boolean) {
  if (usage?.input_tokens === undefined || usage.output_tokens === undefined) {
    if (countUnmetered) run.unmetered++;
  } else {
    const input = usage.input_tokens + (usage.cache_write_tokens ?? 0) * 0.25;
    run.usd += (input * price.input + usage.output_tokens * price.output) / 1_000_000;
  }
}

async function callWithRetry<T>(
  run: LiveRun,
  price: Price,
  options: ResolvedLiveOptions,
  attemptFn: () => Promise<AttemptOutcome<T>>,
): Promise<{ value: T | undefined; ms: number }> {
  if (run.calls > 0 && options.delayMs > 0) await options.sleep(options.delayMs);

  for (let attempt = 0; ; attempt++) {
    const outcome = await attemptFn();
    if (outcome.value !== undefined) {
      run.calls++;
      run.ms.push(outcome.ms);
      meterUsage(run, price, outcome.reply?.usage, true);
      return { value: outcome.value, ms: outcome.ms };
    }
    const canRetry =
      !outcome.timedOut &&
      attempt < options.maxRetries &&
      (outcome.error !== undefined
        ? isRetryableError(outcome.error)
        : outcome.reply !== undefined && isRetryableReply(outcome.reply));
    if (canRetry) {
      meterUsage(run, price, outcome.reply?.usage, false);
      run.retries++;
      const waitMs = backoffDelayMs(attempt, options.baseBackoffMs, options.maxBackoffMs);
      if (waitMs > 0) await options.sleep(waitMs);
      continue;
    }
    run.calls++;
    run.failed++;
    meterUsage(run, price, outcome.reply?.usage, true);
    return { value: undefined, ms: outcome.ms };
  }
}

export async function runLive(
  mode: Mode,
  items: Items,
  provider: Provider,
  price: Price,
  options: LiveOptions = {},
): Promise<LiveRun> {
  const resolved = resolveOptions(options);
  const run: LiveRun = {
    mode,
    model: `${provider.vendor}:${provider.model}`,
    pairs: { visible: [], heldout: [] },
    talkCards: 0,
    calls: 0,
    failed: 0,
    retries: 0,
    late: 0,
    ms: [],
    usd: 0,
    unmetered: 0,
  };
  if (mode === "ignis") await runIgnis(run, items, provider, price, resolved);
  else await runBaseline(run, items, provider, price, resolved);
  return run;
}

async function runIgnis(
  run: LiveRun,
  items: Items,
  provider: Provider,
  price: Price,
  options: ResolvedLiveOptions,
) {
  let lastReply: Reply | undefined;
  let lastError: unknown;
  let attemptTimedOut = false;
  const model = new HedgedModel({
    primary: {
      vendor: provider.vendor,
      model: provider.model,
      complete: async (request, signal) => {
        try {
          const reply = await provider.complete(request, signal);
          lastReply = reply;
          return reply;
        } catch (error) {
          if (signal.aborted && signal.reason === "timeout") attemptTimedOut = true;
          else lastError = error;
          throw error;
        }
      },
    },
    // The adapters' log is not needed: the run keeps its own counts.
    log: () => {},
  });
  const judge: Judge = async (request) => {
    const { value, ms } = await callWithRetry<JudgeResult>(run, price, options, async () => {
      lastReply = undefined;
      lastError = undefined;
      attemptTimedOut = false;
      const from = performance.now();
      const result = await model.judge(request, CALL_TIMEOUT_MS);
      const elapsed = performance.now() - from;
      return {
        value: result ?? undefined,
        ms: elapsed,
        reply: lastReply,
        error: lastError,
        timedOut: attemptTimedOut,
      };
    });
    return { result: value ?? null, ms };
  };
  for (const split of SPLITS)
    for (const row of items.cases[split]) {
      const replayed = await replayCase(row, judge);
      if (replayed.dropped === "late_drop") run.late++;
      run.pairs[split].push(pairOf(row, replayed));
    }
  for (const replayed of await replayTalk(items.talk, judge)) {
    if (replayed.dropped === "late_drop") run.late++;
    if (replayed.card) run.talkCards++;
  }
}

async function runBaseline(
  run: LiveRun,
  items: Items,
  provider: Provider,
  price: Price,
  options: ResolvedLiveOptions,
) {
  const ask = async (item: BaselineItem): Promise<Shown | null> => {
    const { value } = await callWithRetry<Shown | null>(run, price, options, async () => {
      const from = performance.now();
      let reply: Reply | undefined;
      let error: unknown;
      let timedOut = false;
      const signal = AbortSignal.timeout(CALL_TIMEOUT_MS);
      try {
        reply = await provider.complete(item.completion, signal);
      } catch (err) {
        if (signal.aborted) timedOut = true;
        else error = err;
      }
      const ms = performance.now() - from;
      const parsed = reply?.ok ? parseBaseline(reply.text, item) : undefined;
      return { value: parsed, ms, reply, error, timedOut };
    });
    return value ?? null;
  };
  for (const split of SPLITS)
    for (const row of items.cases[split]) {
      const shown = await ask(caseBaseline(row));
      run.pairs[split].push({ category: row.category, expected: row.expect.card, shown });
    }
  for (const item of talkBaseline(items.talk)) if (await ask(item)) run.talkCards++;
}
