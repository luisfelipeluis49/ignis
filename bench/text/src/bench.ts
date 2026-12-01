// The text benchmark (AGENTS.md 16.2). Offline with the scripted judge unless models are named;
// naming one makes a live run, behind the same spend ledger as the audio benchmark.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  loadModelConfig,
  MODEL_KEY_VARIABLES,
  type ModelChoice,
  type ModelVendor,
} from "../../../services/core/src/config.ts";
import { createProvider } from "../../../services/core/src/models/index.ts";
import type { Provider } from "../../../services/core/src/models/provider.ts";
import { BenchError } from "../../audio/src/errors.ts";
import { DEFAULT_LIMIT_USD, ledgerPath, reserve } from "../../audio/src/spend.ts";
import { loadCases, loadTalk, SPLITS, type Split } from "./cases.ts";
import {
  DEFAULT_DELAY_MS,
  DEFAULT_MAX_RETRIES,
  estimateUsd,
  type LiveRun,
  type Mode,
  modelItems,
  plannedCalls,
  runLive,
} from "./live.ts";
import { replayMisread } from "./misread.ts";
import { type Price, priceOf, RETENTION } from "./pricing.ts";
import { replayCase, replayTalk, scriptedJudge, suggestionFor, timeGate } from "./replay.ts";
import { type CaseResult, liveReport, scriptedReport } from "./report.ts";
import { mismatches, pairOf } from "./score.ts";

export const USAGE = `usage: scripts/bench.sh [text] [options]
  (no models)                offline, scripted judge, no keys
  --models a,b | configured  bake-off: vendor:model pairs as Ignis's judge (live)
                             (configured: IGNIS_JUDGE_MODEL and IGNIS_JUDGE_FALLBACK_MODEL)
  --baseline a,b             vendor:model pairs for the plain-prompt baseline (live)
  --price vendor:model=I,O   US$ per million input and output tokens, for an unlisted model
  --max-usd N                limit over all live runs so far (default ${DEFAULT_LIMIT_USD})
  --delay-ms N               pause in ms between live requests (default ${DEFAULT_DELAY_MS})
  --max-retries N            max retries on transient failures per request (default ${DEFAULT_MAX_RETRIES})
  --accept-retention a,b     vendors that may receive the (synthetic) sentences
  --estimate                 print the cost estimate and stop; sends nothing
  --out DIR                  where the report goes (default bench/reports)`;

export interface BenchOptions {
  env?: Record<string, string | undefined>;
  print?: (line: string) => void;
  provider?: (choice: ModelChoice) => Provider;
  ledger?: string;
}

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

function parseNonNegativeNumber(raw: string | undefined, fallback: number, flag: string): number {
  if (raw === undefined) return fallback;
  if (!raw.trim()) throw new BenchError(`${flag} must be a non-negative number`);
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0)
    throw new BenchError(`${flag} must be a non-negative number`);
  return value;
}

function parseNonNegativeInt(raw: string | undefined, fallback: number, flag: string): number {
  if (raw === undefined) return fallback;
  if (!raw.trim()) throw new BenchError(`${flag} must be a non-negative integer`);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0)
    throw new BenchError(`${flag} must be a non-negative integer`);
  return value;
}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      options: {
        models: { type: "string" },
        baseline: { type: "string" },
        price: { type: "string", multiple: true },
        "max-usd": { type: "string" },
        "delay-ms": { type: "string" },
        "max-retries": { type: "string" },
        "accept-retention": { type: "string" },
        estimate: { type: "boolean" },
        out: { type: "string" },
      },
    }).values;
  } catch {
    throw new BenchError(USAGE);
  }
}

async function scripted(date: string): Promise<string> {
  const talk = loadTalk();
  const cases = { visible: loadCases("visible"), heldout: loadCases("heldout") };
  const results: Record<Split, CaseResult[]> = { visible: [], heldout: [] };
  for (const split of SPLITS)
    for (const row of cases[split]) {
      const replayed = await replayCase(row, scriptedJudge);
      results[split].push({
        row,
        pair: pairOf(row, replayed),
        mismatches: mismatches(row, replayed, suggestionFor(row, replayed)),
      });
    }
  const replayed = await replayTalk(talk, scriptedJudge);
  return scriptedReport({
    date,
    results,
    talk: {
      atMs: talk.map((line) => line.at_ms),
      cards: replayed.flatMap((r) => (r.card ? [{ id: r.id, signal: r.card.signal }] : [])),
      escalated: replayed.filter((r) => r.gate === "ESCALATE").length,
    },
    gate: timeGate([...cases.visible, ...cases.heldout], talk),
    misread: replayMisread(talk),
  });
}

interface Target {
  mode: Mode;
  vendor: ModelVendor;
  model: string;
}

function targets(mode: Mode, specs: string[]): Target[] {
  return specs.map((spec) => {
    const [, vendor, model] = /^([a-z]+):([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(spec) ?? [];
    if (!vendor || !model || !Object.hasOwn(MODEL_KEY_VARIABLES, vendor))
      throw new BenchError(
        `${USAGE}\n(a model is vendor:model, vendor anthropic, google or openai)`,
      );
    return { mode, vendor: vendor as ModelVendor, model };
  });
}

function configured(env: Record<string, string | undefined>): string[] {
  const config = loadModelConfig(env, "dev");
  if (config.fake) throw new BenchError("IGNIS_JUDGE_MODEL names no model");
  return [config.primary, config.fallback].flatMap((c) => (c ? [`${c.vendor}:${c.model}`] : []));
}

function givenPrices(values: string[]): Map<string, Price> {
  return new Map(
    values.map((value) => {
      const [, name, input, output] = /^([^=]+)=([\d.]+),([\d.]+)$/.exec(value) ?? [];
      const price: Price = { input: Number(input), output: Number(output), mark: "given" };
      // A price of nothing would switch the spend guard off.
      if (!name || !(price.input > 0) || !(price.output > 0)) throw new BenchError(USAGE);
      return [name, price];
    }),
  );
}

/** A report may have cost money: with `keep`, never write over one. */
function write(out: string | undefined, name: string, text: string, keep: boolean): string {
  const folder = out ?? fileURLToPath(new URL("../../reports", import.meta.url));
  mkdirSync(folder, { recursive: true });
  let path = join(folder, `${name}.md`);
  for (let n = 2; keep && existsSync(path); n++) path = join(folder, `${name}-${n}.md`);
  writeFileSync(path, text);
  return path;
}

/** Returns the path of the report, or null when only estimating. */
export async function bench(argv: string[], options: BenchOptions = {}): Promise<string | null> {
  const { env = process.env, print = console.log } = options;
  const values = parse(argv);
  const delayMs = parseNonNegativeNumber(values["delay-ms"], DEFAULT_DELAY_MS, "--delay-ms");
  const maxRetries = parseNonNegativeInt(
    values["max-retries"],
    DEFAULT_MAX_RETRIES,
    "--max-retries",
  );
  const date = new Date().toISOString().slice(0, 10);
  const named = values.models === "configured" ? configured(env) : list(values.models);
  const wanted = [...targets("ignis", named), ...targets("baseline", list(values.baseline))];

  if (!wanted.length) {
    if (values.estimate || values.models !== undefined || values.baseline !== undefined)
      throw new BenchError(USAGE);
    const path = write(values.out, `${date}-text`, await scripted(date), false);
    print(`report: ${path}`);
    return path;
  }

  const all = { visible: loadCases("visible"), heldout: loadCases("heldout") };
  const talk = loadTalk();
  const items = modelItems(all, talk);
  const excluded = SPLITS.reduce((n, s) => n + all[s].length - items.cases[s].length, 0);
  const given = givenPrices(values.price ?? []);
  const plan: (Target & { price: Price })[] = [];
  let estimate = 0;
  for (const target of wanted) {
    const name = `${target.vendor}:${target.model}`;
    const price = priceOf(target.vendor, target.model, given);
    if (!price) throw new BenchError(`no price for ${name}: give --price ${name}=input,output`);
    const calls = await plannedCalls(target.mode, items);
    const usd = estimateUsd(calls, price);
    estimate += usd;
    plan.push({ ...target, price });
    print(`${target.mode} ${name}: ${calls.length} calls, at most about US$${usd.toFixed(2)}`);
  }
  print(`estimated cost of this run: US$${estimate.toFixed(2)}`);
  const vendors = [...new Set(plan.map((t) => t.vendor))];
  for (const vendor of vendors) print(`retention: ${vendor}: ${RETENTION[vendor]}`);
  if (values.estimate) return null;

  const accepted = list(values["accept-retention"]);
  const refused = vendors.filter((v) => !accepted.includes(v));
  if (refused.length)
    throw new BenchError(
      `no vendor is verified to retain nothing; to send the sentences: --accept-retention ${refused.join(",")}`,
    );
  // A missing key must stop the run before anything is counted as spent.
  const runnable = plan.map((target) => {
    const variable = MODEL_KEY_VARIABLES[target.vendor];
    const apiKey = env[variable];
    if (!apiKey) throw new BenchError(`${variable} is not set`);
    const choice = { vendor: target.vendor, model: target.model, apiKey };
    return { ...target, provider: (options.provider ?? createProvider)(choice) };
  });
  const limit = values["max-usd"] === undefined ? DEFAULT_LIMIT_USD : Number(values["max-usd"]);
  const names = plan.map((t) => `text-${t.mode}:${t.vendor}:${t.model}`);
  const spent = reserve(estimate, names, limit, options.ledger ?? ledgerPath(env));
  print(`running total with this run: US$${spent.after.toFixed(2)} of US$${limit.toFixed(2)}`);

  const runs: LiveRun[] = [];
  for (const { mode, provider, price } of runnable) {
    const run = await runLive(mode, items, provider, price, { delayMs, maxRetries });
    runs.push(run);
    print(`${mode} ${run.model}: ${run.calls} calls, ${run.failed} failed, ${run.retries} retries`);
  }
  const report = liveReport({
    date,
    runs,
    talkAtMs: talk.map((line) => line.at_ms),
    excluded,
    estimateUsd: estimate,
  });
  const path = write(values.out, `${date}-text-bakeoff`, report, true);
  print(`report: ${path}`);
  return path;
}
