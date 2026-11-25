// The bake-off (AGENTS.md 10.3): the same items through each model, as Ignis's judge and as the
// plain-prompt baseline. Every call goes through the backend's vendor adapters.
import { HedgedModel } from "../../../services/core/src/models/hedged.ts";
import {
  type Completion,
  MAX_OUTPUT_TOKENS,
  type Provider,
  type Usage,
} from "../../../services/core/src/models/provider.ts";
import { judgeCompletion } from "../../../services/core/src/models/tasks.ts";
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
  /** Cards that arrived after the deadline (Ignis only: the baseline has none). */
  late: number;
  /** Wall-clock time of each answered call, to the complete answer. */
  ms: number[];
  /** From the tokens the vendor reported; cached input counted at full price. */
  usd: number;
  /** Calls the vendor reported no tokens for (their cost is not in `usd`). */
  unmetered: number;
}

type Meter = (usage: Usage | undefined) => void;

export async function runLive(
  mode: Mode,
  items: Items,
  provider: Provider,
  price: Price,
): Promise<LiveRun> {
  const run: LiveRun = {
    mode,
    model: `${provider.vendor}:${provider.model}`,
    pairs: { visible: [], heldout: [] },
    talkCards: 0,
    calls: 0,
    failed: 0,
    late: 0,
    ms: [],
    usd: 0,
    unmetered: 0,
  };
  const meter: Meter = (usage) => {
    if (usage?.input_tokens === undefined || usage.output_tokens === undefined) run.unmetered++;
    else {
      const input = usage.input_tokens + (usage.cache_write_tokens ?? 0) * 0.25;
      run.usd += (input * price.input + usage.output_tokens * price.output) / 1_000_000;
    }
  };
  if (mode === "ignis") await runIgnis(run, items, provider, meter);
  else await runBaseline(run, items, provider, meter);
  return run;
}

async function runIgnis(run: LiveRun, items: Items, provider: Provider, meter: Meter) {
  let usage: Usage | undefined;
  const model = new HedgedModel({
    primary: {
      vendor: provider.vendor,
      model: provider.model,
      complete: async (request, signal) => {
        const reply = await provider.complete(request, signal);
        usage = reply.usage;
        return reply;
      },
    },
    // The adapters' log is not needed: the run keeps its own counts.
    log: () => {},
  });
  const judge: Judge = async (request) => {
    usage = undefined;
    const from = performance.now();
    const result = await model.judge(request, CALL_TIMEOUT_MS);
    const ms = performance.now() - from;
    run.calls++;
    if (result) run.ms.push(ms);
    else run.failed++;
    meter(usage);
    return { result, ms };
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

async function runBaseline(run: LiveRun, items: Items, provider: Provider, meter: Meter) {
  const ask = async (item: BaselineItem): Promise<Shown | null> => {
    const from = performance.now();
    run.calls++;
    let shown: Shown | null | undefined;
    let usage: Usage | undefined;
    try {
      const signal = AbortSignal.timeout(CALL_TIMEOUT_MS);
      const reply = await provider.complete(item.completion, signal);
      usage = reply.usage;
      if (reply.ok) shown = parseBaseline(reply.text, item);
    } catch {
      // Timed out. The error is not printed: it could quote the request.
    }
    meter(usage);
    if (shown === undefined) run.failed++;
    else run.ms.push(performance.now() - from);
    return shown ?? null;
  };
  for (const split of SPLITS)
    for (const row of items.cases[split]) {
      const shown = await ask(caseBaseline(row));
      run.pairs[split].push({ category: row.category, expected: row.expect.card, shown });
    }
  for (const item of talkBaseline(items.talk)) if (await ask(item)) run.talkCards++;
}
