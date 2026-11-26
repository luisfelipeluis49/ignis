// Prints one JSON document. Per call: session.run time where it runs, and the round trip as the
// main thread sees it. Responsiveness: how late a 5 ms timer on the main thread fires, with the
// models idle, running back to back in the worker, and (control) back to back on the main thread.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { loadModels, type ModelName } from "./models.ts";

const MODELS = "/models";
const TICK_MS = 5;
const CALLS = { silero: 3000, smartTurn: 200 };
const WARMUP = { silero: 50, smartTurn: 5 };

function summary(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) =>
    Number(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]?.toFixed(3));
  return { n: sorted.length, p50Ms: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99), maxMs: at(1) };
}

async function withTimerLag<T>(work: () => Promise<T>) {
  const lags: number[] = [];
  let running = true;
  let last = performance.now();
  const tick = () => {
    const now = performance.now();
    lags.push(Math.max(0, now - last - TICK_MS));
    last = now;
    if (running) setTimeout(tick, TICK_MS);
  };
  setTimeout(tick, TICK_MS);
  const result = await work();
  // Lets a timer held up by the last call fire and be counted.
  await sleep(TICK_MS * 2);
  running = false;
  return { result, timerLag: summary(lags) };
}

const worker = new Worker(new URL("./worker.ts", import.meta.url), {
  workerData: { models: MODELS },
});
const exited = new Promise<number>((resolve) => worker.once("exit", resolve));
const failed = new Promise<never>((_, reject) => worker.once("error", reject));
const reply = <T>() =>
  Promise.race([new Promise<T>((resolve) => worker.once("message", resolve)), failed]);

const { loadMs } = await reply<{ loadMs: Record<ModelName, number> }>();

async function inWorker(name: ModelName) {
  const run: number[] = [];
  const roundTrip: number[] = [];
  let value = Number.NaN;
  for (let i = 0; i < WARMUP[name] + CALLS[name]; i++) {
    const started = performance.now();
    const answered = reply<{ runMs: number; value: number }>();
    worker.postMessage(name);
    const answer = await answered;
    value = answer.value;
    if (i < WARMUP[name]) continue;
    roundTrip.push(performance.now() - started);
    run.push(answer.runMs);
  }
  if (!Number.isFinite(value)) throw new Error(`${name}: no output`);
  return { run: summary(run), roundTrip: summary(roundTrip) };
}

const idle = (await withTimerLag(() => sleep(5000))).timerLag;
const silero = await withTimerLag(() => inWorker("silero"));
const smartTurn = await withTimerLag(() => inWorker("smartTurn"));

worker.postMessage("close");
const workerExitCode = await Promise.race([exited, sleep(5000, -1)]);

const local = await loadModels(MODELS);
for (let i = 0; i < WARMUP.smartTurn; i++) await local.call("smartTurn");
const control = await withTimerLag(async () => {
  const run: number[] = [];
  for (let i = 0; i < CALLS.smartTurn; i++) {
    const started = performance.now();
    await local.call("smartTurn");
    run.push(performance.now() - started);
    await sleep(0); // gives the timers a turn between calls
  }
  return summary(run);
});
await local.release();

const entry = createRequire(import.meta.url).resolve("onnxruntime-node");
const manifest = join(dirname(entry), "..", "package.json");

console.log(
  JSON.stringify(
    {
      at: new Date().toISOString(),
      bun: Bun.version,
      onnxruntimeNode: JSON.parse(readFileSync(manifest, "utf8")).version,
      image: process.env.IMAGE_ID,
      cpuSetup: process.env.CPU_SETUP,
      cpuModel: cpus()[0]?.model,
      threads: { intraOp: 1, interOp: 1 },
      inputs: "synthetic; Smart Turn feature extraction not included",
      timerMs: TICK_MS,
      workerLoadMs: loadMs,
      idle: { timerLag: idle },
      worker: {
        silero: { ...silero.result, timerLag: silero.timerLag },
        smartTurn: { ...smartTurn.result, timerLag: smartTurn.timerLag },
        exitCode: workerExitCode,
      },
      controlMainThread: { smartTurn: { run: control.result, timerLag: control.timerLag } },
    },
    null,
    2,
  ),
);
