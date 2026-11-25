// The report bake-off (AGENTS.md 10.3): the same transcripts through each model, then a blind
// sheet for a teacher. Every run with models is live and sits behind the spend ledger shared with
// the other benchmarks. Calls go through the backend's vendor adapters and report rules.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  MODEL_KEY_VARIABLES,
  type ModelChoice,
  type ModelVendor,
} from "../../../services/core/src/config.ts";
import { HedgedModel } from "../../../services/core/src/models/hedged.ts";
import { createProvider } from "../../../services/core/src/models/index.ts";
import type { Completion, Provider, Usage } from "../../../services/core/src/models/provider.ts";
import { reportCompletion } from "../../../services/core/src/models/tasks.ts";
import type { ReportRequest } from "../../../services/core/src/models/types.ts";
import { applyReportRules } from "../../../services/core/src/workers/report/index.ts";
import { BenchError } from "../../audio/src/errors.ts";
import { DEFAULT_LIMIT_USD, ledgerPath, reserve } from "../../audio/src/spend.ts";
import { type Price, priceOf, RETENTION } from "../../text/src/pricing.ts";
import { type Answer, answerKey, gradingSheet, type Run } from "./sheet.ts";
import { loadTranscripts, SYNTHETIC } from "./transcripts.ts";

export const USAGE = `usage: bun bench/report/src/main.ts --models vendor:model[,...] [options]
  --transcripts FILE         default: the committed synthetic ones
  --price vendor:model=I,O   US$ per million input and output tokens, for an unlisted model
  --max-usd N                limit over all live runs so far (default ${DEFAULT_LIMIT_USD})
  --accept-retention a,b     vendors that may receive the sentences
  --estimate                 print the cost estimate and stop; sends nothing
  --out DIR                  where the sheet and key go (default bench/report/out);
                             required, and outside the checkout, for real transcripts`;

export interface BenchOptions {
  env?: Record<string, string | undefined>;
  print?: (line: string) => void;
  provider?: (choice: ModelChoice) => Provider;
  ledger?: string;
  random?: () => number;
}

const CHECKOUT = fileURLToPath(new URL("../../..", import.meta.url));

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      options: {
        models: { type: "string" },
        transcripts: { type: "string" },
        price: { type: "string", multiple: true },
        "max-usd": { type: "string" },
        "accept-retention": { type: "string" },
        estimate: { type: "boolean" },
        out: { type: "string" },
      },
    }).values;
  } catch {
    throw new BenchError(USAGE);
  }
}

function target(spec: string): { vendor: ModelVendor; model: string } {
  const [, vendor, model] = /^([a-z]+):([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(spec) ?? [];
  if (!vendor || !model || !Object.hasOwn(MODEL_KEY_VARIABLES, vendor))
    throw new BenchError(`${USAGE}\n(vendor is anthropic, google or openai)`);
  return { vendor: vendor as ModelVendor, model };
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

/** An upper estimate: three characters to a token, cache writes, every answer at the cap. */
export function estimateUsd(calls: Completion[], price: Price): number {
  let usd = 0;
  for (const { instructions, context, input, schema, maxOutputTokens = 0 } of calls) {
    const characters = instructions.length + context.length + input.length;
    const tokens = Math.ceil((characters + JSON.stringify(schema).length) / 3) + 200;
    usd += tokens * price.input * 1.25 + maxOutputTokens * price.output;
  }
  return usd / 1_000_000;
}

async function run(requests: ReportRequest[], provider: Provider, price: Price): Promise<Run> {
  const result: Run = {
    model: `${provider.vendor}:${provider.model}`,
    answers: [],
    usd: 0,
    unmetered: 0,
  };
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
  for (const request of requests) {
    usage = undefined;
    const from = performance.now();
    const raw = await model.report(request);
    const answer: Answer = {
      body: applyReportRules(request, raw),
      proposed: raw?.my_sentences.length ?? 0,
      ms: performance.now() - from,
    };
    result.answers.push(answer);
    // Set while the model was asked, which the compiler does not see.
    const used = usage as Usage | undefined;
    if (used?.input_tokens === undefined || used.output_tokens === undefined) result.unmetered++;
    else {
      const input = used.input_tokens + (used.cache_write_tokens ?? 0) * 0.25;
      result.usd += (input * price.input + used.output_tokens * price.output) / 1_000_000;
    }
  }
  return result;
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}

/** A run has cost money: never write over an earlier one. */
function write(folder: string, date: string, sheet: string, key: object): string {
  mkdirSync(folder, { recursive: true });
  let stem = join(folder, `${date}-report-bakeoff`);
  for (let n = 2; existsSync(`${stem}.md`); n++) stem = join(folder, `${date}-report-bakeoff-${n}`);
  writeFileSync(`${stem}.md`, sheet);
  writeFileSync(`${stem}.key.json`, `${JSON.stringify(key, null, 2)}\n`);
  return `${stem}.md`;
}

/** Returns the path of the grading sheet, or null when only estimating. */
export async function bench(argv: string[], options: BenchOptions = {}): Promise<string | null> {
  const { env = process.env, print = console.log, random = Math.random } = options;
  const values = parse(argv);
  const wanted = list(values.models).map(target);
  if (!wanted.length) throw new BenchError(USAGE);
  const { synthetic, requests } = loadTranscripts(values.transcripts ?? SYNTHETIC);
  const out = values.out && resolve(values.out);
  if (!synthetic && (!out || `${out}${sep}`.startsWith(`${resolve(CHECKOUT)}${sep}`)))
    throw new BenchError("real transcripts: give --out, a folder outside the checkout");
  const folder = out || join(dirname(SYNTHETIC), "..", "out");

  const given = givenPrices(values.price ?? []);
  const calls = requests.map(reportCompletion);
  let estimate = 0;
  const plan = wanted.map((choice) => {
    const name = `${choice.vendor}:${choice.model}`;
    const price = priceOf(choice.vendor, choice.model, given);
    if (!price) throw new BenchError(`no price for ${name}: give --price ${name}=input,output`);
    const usd = estimateUsd(calls, price);
    estimate += usd;
    print(`${name}: ${calls.length} calls, at most about US$${usd.toFixed(2)}`);
    return { ...choice, price };
  });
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
  const runnable = plan.map(({ vendor, model, price }) => {
    const variable = MODEL_KEY_VARIABLES[vendor];
    const apiKey = env[variable];
    if (!apiKey) throw new BenchError(`${variable} is not set`);
    return { price, provider: (options.provider ?? createProvider)({ vendor, model, apiKey }) };
  });
  const limit = values["max-usd"] === undefined ? DEFAULT_LIMIT_USD : Number(values["max-usd"]);
  const names = plan.map((t) => `report:${t.vendor}:${t.model}`);
  const spent = reserve(estimate, names, limit, options.ledger ?? ledgerPath(env));
  print(`running total with this run: US$${spent.after.toFixed(2)} of US$${limit.toFixed(2)}`);

  const runs: Run[] = [];
  for (const { provider, price } of runnable) {
    const result = await run(requests, provider, price);
    runs.push(result);
    // No count of failures per model here: it would help to unblind the sheet.
    print(`${result.model}: ${result.answers.length} transcripts done`);
  }
  const blind = shuffled(runs, random);
  const date = new Date().toISOString().slice(0, 10);
  const sheet = gradingSheet({ date, synthetic, requests, runs: blind });
  const path = write(folder, date, sheet, answerKey(blind, estimate));
  print(`grading sheet: ${path} (the key is beside it: open it after grading)`);
  return path;
}
