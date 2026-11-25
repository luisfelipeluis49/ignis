// The decision rule of the Node-versus-Deno spike (AGENTS.md 10.1), committed before the first
// measurement. `node decide.mjs` applies it to results/ and prints the tables and the verdict.
//
// Candidates: Node 22 (node:22-slim) and Deno 2 (denoland/deno:2.9.8). Node 24 (node:24-slim) is a
// third column for the end-of-life question only; it never changes the outcome.
//
// 1. Hard failures. A candidate loses if any of these cannot be made to work with the shared
//    TypeScript source: onnxruntime in-process (Silero VAD, Smart Turn; if the native add-on fails
//    and WASM works, WASM is what is compared); Opus decode in-process (any working library);
//    Postgres over TLS with transaction-local set_config and row-level security (any driver);
//    Valkey Streams (any client); each AWS SDK v3, speech and model vendor SDK (import and client
//    construction; AWS also a request to a local stub); importing packages/contracts unmodified.
//    Both with a hard failure: inconclusive.
// 2. Performance. Only two metrics decide, from the load test (200 streams, server on 1 CPU and
//    2 GB, 3 repeats of at least 5 measured minutes): p95 event latency, and steady RSS (median
//    VmRSS of the server process over the measured window). Each is the median of the 3 repeats.
//    A candidate wins a metric only if its value is at most 0.8 times the other's AND the two
//    sets of three repeat values do not overlap. A candidate wins if it wins at least one metric
//    and the other wins none.
// 3. Otherwise (inconclusive): the default, Node.js 22 LTS.
// Deno is measured with npm:ws (same code as Node) and with Deno.serve; the variant with the lower
// median p95 is Deno's result for both metrics.
// A repeat is invalid and rerun (discards are reported) if the load generator's p99 send lateness
// exceeds 10 ms, a stream disconnects, or frames or events are lost. A candidate that cannot
// sustain the load in most attempts loses the latency metric.
// Everything else (test runner, type-check, image size, cold start, higher stream counts) is
// reported and does not decide.
//
// Libraries on the winning runtime, only among those that passed there: validation Ajv (used by
// packages/contracts); Opus native only if it decodes more than 20% faster than the best WASM
// library, else WASM (the load test uses this pick, made on Node 22, everywhere); Postgres pg
// unless it fails a check that postgres passes; a pure-JavaScript Valkey client over a native one
// if both pass; ws for the socket unless Deno wins with Deno.serve; test runner Vitest on Node,
// deno test on Deno.
import { existsSync, readdirSync, readFileSync } from "node:fs";

const dir = new URL("./results/", import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, dir), "utf8"));
const files = existsSync(dir) ? readdirSync(dir) : [];
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const loads = files.filter((f) => /^load-.*\.json$/.test(f)).map(read);
const configs = new Map();
for (const run of loads) {
  if (!configs.has(run.config)) configs.set(run.config, []);
  configs.get(run.config).push(run);
}

const summary = {};
for (const [config, runs] of configs) {
  const valid = runs.filter((r) => r.valid);
  const of = (pick) => valid.map(pick);
  summary[config] = {
    validRepeats: valid.length,
    discarded: runs.length - valid.length,
  };
  if (!valid.length) continue;
  for (const [key, pick] of Object.entries({
    p50: (r) => r.latencyMs.p50,
    p95: (r) => r.latencyMs.p95,
    p99: (r) => r.latencyMs.p99,
    rssMiB: (r) => r.rssMiB.median,
    cpuPercent: (r) => r.serverCpuPercent,
  })) {
    const values = of(pick);
    summary[config][key] = {
      median: median(values),
      min: Math.min(...values),
      max: Math.max(...values),
    };
  }
}
console.log("Load test (median [min..max] of valid repeats)");
for (const [config, s] of Object.entries(summary)) {
  const cell = (v) =>
    v ? `${v.median.toFixed(2)} [${v.min.toFixed(2)}..${v.max.toFixed(2)}]` : "-";
  console.log(
    `  ${config}: n=${s.validRepeats} discarded=${s.discarded} p50=${cell(s.p50)} ms ` +
      `p95=${cell(s.p95)} ms p99=${cell(s.p99)} ms rss=${cell(s.rssMiB)} MiB cpu=${cell(s.cpuPercent)} %`,
  );
}

const hard = { node22: [], deno: [] };
for (const runtime of Object.keys(hard)) {
  const file = `compat-${runtime}.json`;
  if (!files.includes(file)) {
    hard[runtime].push("not measured");
    continue;
  }
  const { checks } = read(file);
  const groups = new Map();
  for (const check of checks) {
    if (!check.hard) continue;
    // Checks sharing a group are alternatives: one pass is enough.
    groups.set(check.hard, (groups.get(check.hard) ?? false) || check.ok);
  }
  for (const [group, ok] of groups) if (!ok) hard[runtime].push(group);
}
console.log("Hard failures", JSON.stringify(hard));

const node = summary.node22;
const denoVariants = ["deno-ws", "deno-serve"].filter((c) => summary[c]?.p95);
const denoName = denoVariants.sort((a, b) => summary[a].p95.median - summary[b].p95.median)[0];
const deno = denoName ? summary[denoName] : undefined;
const wins = (a, b) => a.median <= 0.8 * b.median && a.max < b.min;

let verdict;
const nodeFails = hard.node22.length > 0;
const denoFails = hard.deno.length > 0;
if (nodeFails !== denoFails) {
  verdict = nodeFails ? "Deno 2 (Node 22 has a hard failure)" : "Node 22 (Deno has a hard failure)";
} else if (nodeFails || !node?.p95 || !deno) {
  verdict = "inconclusive: default Node 22";
} else {
  const metrics = ["p95", "rssMiB"];
  const nodeWins = metrics.filter((m) => wins(node[m], deno[m]));
  const denoWins = metrics.filter((m) => wins(deno[m], node[m]));
  console.log(`Deno variant compared: ${denoName}`);
  console.log(`Metrics won: node22=[${nodeWins}] deno=[${denoWins}]`);
  if (nodeWins.length && !denoWins.length) verdict = "Node 22 wins";
  else if (denoWins.length && !nodeWins.length) verdict = "Deno 2 wins";
  else verdict = "inconclusive: default Node 22";
}
console.log("Verdict:", verdict);
