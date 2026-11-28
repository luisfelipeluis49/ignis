// Benchmarks Silero VAD and Smart Turn v3.2 (with real mel-feature extraction) through
// startWorkerModels() on Bun under single-call and concurrent practice session load.
//
//   IGNIS_VOICE_MODELS_DIR=/tmp/ignis-voice-models-30 \
//     services/core/node_modules/.bin/bun run bench/practice-cpu/run.ts
import { existsSync, readFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { resolve } from "node:path";
import { TURN_SAMPLES, turnFeatures } from "../../services/core/src/practice/features.ts";
import {
  DEFAULT_MODELS_DIR,
  MAX_SESSIONS,
  MAX_WAITING_CALLS,
  modelPaths,
  startWorkerModels,
  VAD_CONTEXT,
  VAD_STATE,
  VAD_WINDOW,
  VoiceBusyError,
  type VoiceModels,
} from "../../services/core/src/practice/voice.ts";

const WINDOW_MS = VAD_WINDOW / 16; // 32 ms at 16 kHz
const FRAME_BUDGET_MS = 32;
const TURN_TARGET_MS = 200;
const MAX_SESSION_BACKLOG_WINDOWS = 15; // ~500 ms (MAX_BACKLOG = 8000 samples in turn.ts)

interface LatencySummary {
  n: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  meanMs: number;
}

interface ProcStatus {
  threads: number;
  vmRssMiB: number;
  vmHwmMiB: number;
}

interface ScenarioMetrics {
  scenario: string;
  sessions: number;
  durationMs: number;
  cpuUserMs: number;
  cpuSystemMs: number;
  cpuTotalMs: number;
  cpuCores: number;
  maxQueueDepth: number;
  vadCalls: number;
  vadOverBudget: number;
  vadLatency: LatencySummary;
  turnCalls: number;
  turnOverTarget: number;
  turnLatency: LatencySummary;
  busyErrors: number;
  backlogDrops: number;
  rssMiB: number;
  peakRssMiB: number | null;
  threads: number | null;
}

function round3(value: number): number {
  return Number(value.toFixed(3));
}

function summarize(values: number[]): LatencySummary {
  if (values.length === 0) {
    return { n: 0, minMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, meanMs: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) =>
    round3(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    n: sorted.length,
    minMs: round3(sorted[0] ?? 0),
    p50Ms: at(0.5),
    p95Ms: at(0.95),
    p99Ms: at(0.99),
    maxMs: round3(sorted[sorted.length - 1] ?? 0),
    meanMs: round3(sum / sorted.length),
  };
}

function readProcStatus(): ProcStatus | null {
  if (!existsSync("/proc/self/status")) return null;
  const text = readFileSync("/proc/self/status", "utf8");
  const parseField = (name: string): number => {
    const match = text.match(new RegExp(`^${name}:\\s+(\\d+)`, "m"));
    return match ? Number(match[1]) : 0;
  };
  return {
    threads: parseField("Threads"),
    vmRssMiB: round3(parseField("VmRSS") / 1024),
    vmHwmMiB: round3(parseField("VmHWM") / 1024),
  };
}

function makeWave(length: number): Float32Array {
  return Float32Array.from({ length }, (_, i) => 0.3 * Math.sin(i / 5));
}

/** Deterministic PRNG (mulberry32) so bursty collision runs are reproducible. */
function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

async function measureSequential(
  models: VoiceModels,
  vadInput: Float32Array,
  turnInput: Float32Array,
) {
  const featLatencies: number[] = [];
  for (let i = 0; i < 5; i++) turnFeatures(turnInput);
  for (let i = 0; i < 30; i++) {
    const t0 = performance.now();
    const features = turnFeatures(turnInput);
    featLatencies.push(performance.now() - t0);
    if (features.length === 0) throw new Error("empty features");
  }

  let state: Float32Array = new Float32Array(VAD_STATE);
  for (let i = 0; i < 100; i++) {
    state = (await models.vad(vadInput, state)).state;
  }
  const vadLatencies: number[] = [];
  const vadCpu0 = process.cpuUsage();
  const vadWall0 = performance.now();
  for (let i = 0; i < 1000; i++) {
    const t0 = performance.now();
    const reply = await models.vad(vadInput, state);
    vadLatencies.push(performance.now() - t0);
    state = reply.state;
  }
  const vadWallMs = performance.now() - vadWall0;
  const vadCpu = process.cpuUsage(vadCpu0);

  for (let i = 0; i < 5; i++) await models.turn(turnInput);
  const turnLatencies: number[] = [];
  const turnCpu0 = process.cpuUsage();
  const turnWall0 = performance.now();
  for (let i = 0; i < 50; i++) {
    const t0 = performance.now();
    await models.turn(turnInput);
    turnLatencies.push(performance.now() - t0);
  }
  const turnWallMs = performance.now() - turnWall0;
  const turnCpu = process.cpuUsage(turnCpu0);

  return {
    turnFeaturesOnly: summarize(featLatencies),
    vad: {
      latency: summarize(vadLatencies),
      wallMs: round3(vadWallMs),
      cpuTotalMs: round3((vadCpu.user + vadCpu.system) / 1000),
      cpuCores: round3((vadCpu.user + vadCpu.system) / 1000 / vadWallMs),
    },
    turnEndToEnd: {
      latency: summarize(turnLatencies),
      wallMs: round3(turnWallMs),
      cpuTotalMs: round3((turnCpu.user + turnCpu.system) / 1000),
      cpuCores: round3((turnCpu.user + turnCpu.system) / 1000 / turnWallMs),
    },
  };
}

interface Cadence {
  name: string;
  /** Fraction of each cycle the learner speaks (1.0 = continuous speech, 0.55 = realistic F11). */
  speechDutyCycle: number;
  /** Cycle period in ms; one Smart Turn check fires per cycle after speech ends. */
  cycleMs: number;
  /** Exact integer multiple of cycleMs so duty cycle and turn counts do not skew at low N. */
  durationMs: number;
  /**
   * Staggered distributes phases evenly across cycleMs; bursty clusters session pause boundaries
   * with deterministic jitter so multiple sessions collide on models.turn().
   */
  phaseMode: "staggered" | "bursty";
  sessionCounts: readonly number[];
}

const CADENCES: readonly Cadence[] = [
  {
    name: "realistic_55pct_staggered",
    speechDutyCycle: 0.55,
    cycleMs: 5500,
    durationMs: 11_000, // 2 exact cycles
    phaseMode: "staggered",
    sessionCounts: [1, 5, 10, 20],
  },
  {
    name: "worst_case_100pct_staggered",
    speechDutyCycle: 1.0,
    cycleMs: 3000,
    durationMs: 12_000, // 4 exact cycles
    phaseMode: "staggered",
    sessionCounts: [1, 5, 10, 20],
  },
  {
    name: "realistic_55pct_bursty_colliding",
    speechDutyCycle: 0.55,
    cycleMs: 5500,
    durationMs: 11_000, // 2 exact cycles
    phaseMode: "bursty",
    sessionCounts: [5, 10, 20],
  },
];

function buildSchedule(sessions: number, cadence: Cadence) {
  const phaseOffsets = new Float64Array(sessions);
  const nextTurnAt = new Float64Array(sessions);
  const speakWindowMs = cadence.cycleMs * cadence.speechDutyCycle;

  if (cadence.phaseMode === "staggered") {
    for (let i = 0; i < sessions; i++) {
      const phase = (i * cadence.cycleMs) / sessions;
      phaseOffsets[i] = phase;
      let firstTurn = speakWindowMs - (phase % cadence.cycleMs);
      if (firstTurn <= 0) firstTurn += cadence.cycleMs;
      nextTurnAt[i] = firstTurn;
    }
    return { phaseOffsets, nextTurnAt };
  }

  // Deterministic clustered bursts: sessions group around 2 conversational turn windows
  // with +/- 160 ms jitter so 2-5+ sessions realistically trigger Smart Turn together.
  const rng = makeRng(0x30_c9 + sessions);
  const clusters = [1200, 3900];
  for (let i = 0; i < sessions; i++) {
    const clusterCenter = clusters[i % clusters.length] ?? 1200;
    const jitter = (rng() - 0.5) * 320;
    const targetTurnAt = Math.max(
      WINDOW_MS,
      Math.min(cadence.cycleMs - WINDOW_MS, clusterCenter + jitter),
    );
    const phase = (speakWindowMs - targetTurnAt + cadence.cycleMs) % cadence.cycleMs;
    phaseOffsets[i] = phase;
    nextTurnAt[i] = targetTurnAt;
  }
  return { phaseOffsets, nextTurnAt };
}

async function runConcurrentScenario(
  models: VoiceModels,
  sessions: number,
  cadence: Cadence,
  vadInput: Float32Array,
  turnInput: Float32Array,
): Promise<ScenarioMetrics> {
  const vadLatencies: number[] = [];
  const turnLatencies: number[] = [];
  let vadOverBudget = 0;
  let turnOverTarget = 0;
  let busyErrors = 0;
  let backlogDrops = 0;
  let inFlight = 0;
  let maxQueueDepth = 0;

  // Each session keeps its own serialized chain (matching SmartTurnDetector in turn.ts),
  // capped at MAX_SESSION_BACKLOG_WINDOWS waiting frames.
  const states: Float32Array[] = Array.from(
    { length: sessions },
    () => new Float32Array(VAD_STATE),
  );
  const pendingWindows = new Int32Array(sessions);
  const chains = Array.from({ length: sessions }, () => Promise.resolve());
  const { phaseOffsets, nextTurnAt } = buildSchedule(sessions, cadence);

  const cpu0 = process.cpuUsage();
  const startedAt = performance.now();

  const trackCall = async <T>(fn: () => Promise<T>): Promise<T> => {
    inFlight++;
    if (inFlight > maxQueueDepth) maxQueueDepth = inFlight;
    try {
      return await fn();
    } finally {
      inFlight--;
    }
  };

  const enqueueSession = (idx: number, doTurn: boolean) => {
    if ((pendingWindows[idx] ?? 0) >= MAX_SESSION_BACKLOG_WINDOWS) {
      backlogDrops++;
      return;
    }
    pendingWindows[idx] = (pendingWindows[idx] ?? 0) + 1;
    chains[idx] = (chains[idx] ?? Promise.resolve())
      .then(async () => {
        const vadStart = performance.now();
        try {
          const current = states[idx] ?? new Float32Array(VAD_STATE);
          const reply = await trackCall(() => models.vad(vadInput, current));
          const elapsed = performance.now() - vadStart;
          vadLatencies.push(elapsed);
          if (elapsed > FRAME_BUDGET_MS) vadOverBudget++;
          states[idx] = reply.state;
        } catch (error) {
          if (error instanceof VoiceBusyError) busyErrors++;
          else throw error;
        }
        if (doTurn) {
          const turnStart = performance.now();
          try {
            await trackCall(() => models.turn(turnInput));
            const elapsed = performance.now() - turnStart;
            turnLatencies.push(elapsed);
            if (elapsed > TURN_TARGET_MS) turnOverTarget++;
          } catch (error) {
            if (error instanceof VoiceBusyError) busyErrors++;
            else throw error;
          }
        }
      })
      .finally(() => {
        pendingWindows[idx] = Math.max(0, (pendingWindows[idx] ?? 0) - 1);
      });
  };

  const totalTicks = Math.floor(cadence.durationMs / WINDOW_MS);
  for (let tick = 1; tick <= totalTicks; tick++) {
    const targetAt = startedAt + tick * WINDOW_MS;
    const waitMs = targetAt - performance.now();
    if (waitMs > 1) await Bun.sleep(waitMs);
    const elapsed = tick * WINDOW_MS;

    for (let i = 0; i < sessions; i++) {
      const cyclePos = (elapsed + (phaseOffsets[i] ?? 0)) % cadence.cycleMs;
      const isSpeaking =
        cadence.speechDutyCycle >= 1 || cyclePos < cadence.cycleMs * cadence.speechDutyCycle;
      let doTurn = false;
      if (elapsed >= (nextTurnAt[i] ?? Number.POSITIVE_INFINITY)) {
        doTurn = true;
        nextTurnAt[i] = (nextTurnAt[i] ?? elapsed) + cadence.cycleMs;
      }
      if (isSpeaking || doTurn) enqueueSession(i, doTurn);
    }
  }

  // Drain all scheduled session work cleanly before stopping the wall/CPU clock.
  await Promise.all(chains);
  const wallMs = performance.now() - startedAt;
  const cpu = process.cpuUsage(cpu0);
  const cpuUserMs = round3(cpu.user / 1000);
  const cpuSystemMs = round3(cpu.system / 1000);
  const cpuTotalMs = round3(cpuUserMs + cpuSystemMs);
  const proc = readProcStatus();

  return {
    scenario: cadence.name,
    sessions,
    durationMs: round3(wallMs),
    cpuUserMs,
    cpuSystemMs,
    cpuTotalMs,
    cpuCores: round3(cpuTotalMs / wallMs),
    maxQueueDepth,
    vadCalls: vadLatencies.length,
    vadOverBudget,
    vadLatency: summarize(vadLatencies),
    turnCalls: turnLatencies.length,
    turnOverTarget,
    turnLatency: summarize(turnLatencies),
    busyErrors,
    backlogDrops,
    rssMiB: round3(process.memoryUsage().rss / 1024 / 1024),
    peakRssMiB: proc?.vmHwmMiB ?? null,
    threads: proc?.threads ?? null,
  };
}

async function measureBackpressureProbe(
  models: VoiceModels,
  vadInput: Float32Array,
  turnInput: Float32Array,
) {
  // Hold the single worker with one turn call while bursting MAX_WAITING_CALLS + 20 VAD calls.
  let succeeded = 0;
  let busyRejected = 0;
  const calls: Promise<void>[] = [
    models.turn(turnInput).then(
      () => {
        succeeded++;
      },
      (error) => {
        if (error instanceof VoiceBusyError) busyRejected++;
        else throw error;
      },
    ),
  ];
  const vadBurst = MAX_WAITING_CALLS + 20;
  for (let i = 0; i < vadBurst; i++) {
    calls.push(
      models.vad(vadInput, new Float32Array(VAD_STATE)).then(
        () => {
          succeeded++;
        },
        (error) => {
          if (error instanceof VoiceBusyError) busyRejected++;
          else throw error;
        },
      ),
    );
  }
  await Promise.all(calls);
  return { submitted: calls.length, succeeded, busyRejected, maxWaitingCalls: MAX_WAITING_CALLS };
}

function resolveModelsDir(): string {
  const dir = resolve(process.env.IGNIS_VOICE_MODELS_DIR || DEFAULT_MODELS_DIR);
  try {
    modelPaths(dir);
    return dir;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(
      `Voice models unavailable in ${dir}: ${detail}\n` +
        `Fetch them with: corepack pnpm --filter @ignis/core models /tmp/ignis-voice-models-30\n` +
        `Then run with: IGNIS_VOICE_MODELS_DIR=/tmp/ignis-voice-models-30`,
    );
    process.exit(1);
  }
}

const modelsDir = resolveModelsDir();
const procBeforeWorker = readProcStatus();
const models = await startWorkerModels(modelsDir, () => {
  console.error("voice worker exited unexpectedly");
  process.exit(1);
});
const procAfterWorker = readProcStatus();

const vadInput = makeWave(VAD_CONTEXT + VAD_WINDOW);
const turnInput = makeWave(TURN_SAMPLES);

const sequential = await measureSequential(models, vadInput, turnInput);
const procAfterWarm = readProcStatus();

const concurrent: ScenarioMetrics[] = [];
for (const cadence of CADENCES) {
  for (const sessions of cadence.sessionCounts) {
    concurrent.push(await runConcurrentScenario(models, sessions, cadence, vadInput, turnInput));
  }
}

const backpressureProbe = await measureBackpressureProbe(models, vadInput, turnInput);

await models.close();

const hostCpus = cpus();
const report = {
  at: new Date().toISOString(),
  runtime: {
    bun: Bun.version,
    platform: process.platform,
    arch: process.arch,
  },
  host: {
    cpuModel: hostCpus[0]?.model ?? "unknown",
    logicalCores: hostCpus.length,
    totalRamMiB: Math.round(totalmem() / 1024 / 1024),
  },
  constants: {
    vadInputSamples: VAD_CONTEXT + VAD_WINDOW,
    turnInputSamples: TURN_SAMPLES,
    maxSessions: MAX_SESSIONS,
    maxWaitingCalls: MAX_WAITING_CALLS,
    workerOrtOptions: { intraOpNumThreads: 1, interOpNumThreads: 1 },
  },
  threadsObserved: {
    beforeWorker: procBeforeWorker?.threads ?? null,
    afterWorkerStart: procAfterWorker?.threads ?? null,
    afterInference: procAfterWarm?.threads ?? null,
  },
  sequential,
  concurrent,
  backpressureProbe,
};

console.log(JSON.stringify(report, null, 2));
