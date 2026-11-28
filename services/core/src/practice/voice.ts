// The two voice models behind a port (AGENTS.md 10.5): the worker thread, and the check that the
// downloaded files are the recorded ones (models.json, fetch-models.ts).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import manifest from "./models.json" with { type: "json" };

/** 32 ms of audio at 16 kHz. */
export const VAD_WINDOW = 512;
/** Samples of the window before, which Silero takes in front of each window. */
export const VAD_CONTEXT = 64;
export const VAD_STATE = 2 * 1 * 128;
/** Live sessions one practice task takes (locked per D-113 for 1 vCPU sizing). */
export const MAX_SESSIONS = 10;
/** Calls waiting for the worker: each session has one at a time, and a closed one may leave one. */
export const MAX_WAITING_CALLS = 2 * MAX_SESSIONS;

export interface VoiceModels {
  /** `input` is VAD_CONTEXT + VAD_WINDOW samples; `state` is carried from window to window. */
  vad(
    input: Float32Array,
    state: Float32Array,
  ): Promise<{ probability: number; state: Float32Array }>;
  /** The probability that the turn in `audio` (its end) is complete. */
  turn(audio: Float32Array): Promise<number>;
  close(): Promise<void>;
}

export type WorkerRequest =
  | { id: number; type: "vad"; input: Float32Array; state: Float32Array }
  | { id: number; type: "turn"; audio: Float32Array };

export type WorkerReply =
  | { id: number; probability: number; state?: Float32Array }
  | { id: number; failed: true };

/** The worker has all it can hold: the caller skips this call. */
export class VoiceBusyError extends Error {
  override name = "VoiceBusyError";
}

/** At most `max` calls unanswered at a time; more are refused at once. */
export function boundedModels(models: VoiceModels, max = MAX_WAITING_CALLS): VoiceModels {
  let waiting = 0;
  async function call<T>(run: () => Promise<T>): Promise<T> {
    if (waiting >= max) throw new VoiceBusyError("the worker is busy");
    waiting++;
    try {
      return await run();
    } finally {
      waiting--;
    }
  }
  return {
    vad: (input, state) => call(() => models.vad(input, state)),
    turn: (audio) => call(() => models.turn(audio)),
    close: () => models.close(),
  };
}

export const MODEL_FILES = manifest;
export const DEFAULT_MODELS_DIR = join(import.meta.dir, "..", "..", "models");

export const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

export class VoiceModelsError extends Error {
  override name = "VoiceModelsError";
}

/** Throws, naming the file, unless every model is there with its recorded checksum. */
export function modelPaths(dir: string): { silero: string; smartTurn: string } {
  const [silero, smartTurn] = MODEL_FILES.map((model) => {
    const path = join(dir, model.file);
    let data: Uint8Array;
    try {
      data = readFileSync(path);
    } catch {
      throw new VoiceModelsError(`${model.file} is missing from the voice models directory`);
    }
    if (sha256(data) !== model.sha256)
      throw new VoiceModelsError(`${model.file} does not have the recorded sha256`);
    return path;
  }) as [string, string];
  return { silero, smartTurn };
}

type Answer = Extract<WorkerReply, { probability: number }>;
type Waiting = { resolve(reply: Answer): void; reject(error: Error): void };
type Body<T> = T extends unknown ? Omit<T, "id"> : never;

/** One worker serves every session. `failed` is called once if it dies. */
export async function startWorkerModels(
  dir: string,
  failed: () => void = () => {},
): Promise<VoiceModels> {
  const worker = new Worker(new URL("./voice-worker.ts", import.meta.url), {
    workerData: modelPaths(dir),
  });
  const waiting = new Map<number, Waiting>();
  let next = 0;
  let dead = false;
  let closing = false;
  const lose = () => {
    if (dead) return;
    dead = true;
    for (const call of waiting.values()) call.reject(new VoiceModelsError("the worker is gone"));
    waiting.clear();
    if (!closing) failed();
  };
  await new Promise<void>((resolve, reject) => {
    worker.once("error", () => reject(new VoiceModelsError("the worker did not start")));
    worker.once("message", () => resolve());
  });
  worker.on("message", (reply: WorkerReply) => {
    const call = waiting.get(reply.id);
    waiting.delete(reply.id);
    if ("failed" in reply) call?.reject(new VoiceModelsError("a model call failed"));
    else call?.resolve(reply);
  });
  worker.on("error", lose);
  worker.on("exit", lose);

  const call = (body: Body<WorkerRequest>) =>
    new Promise<Answer>((resolve, reject) => {
      if (dead) return reject(new VoiceModelsError("the worker is gone"));
      const id = ++next;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ ...body, id });
    });

  // Every entry of `waiting` is a call that has not settled, so this bounds the map.
  return boundedModels({
    async vad(input, state) {
      const reply = await call({ type: "vad", input, state });
      return { probability: reply.probability, state: reply.state as Float32Array };
    },
    async turn(audio) {
      return (await call({ type: "turn", audio })).probability;
    },
    async close() {
      closing = true;
      await worker.terminate();
    },
  });
}
