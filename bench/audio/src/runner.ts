// Streams one recording through a recogniser the way a client would: 20 ms chunks at real-time
// pace, only speech, with the voice-activity padding of the desktop capture pipeline
// (apps/desktop/crates/capture/src/pipeline.rs). Speech is taken from the labelled word times.
// What the recogniser says is held in memory only.
import type { AsrAdapter, AsrStream } from "../../../services/core/src/asr/types.ts";
import type { Labels, Recording } from "./corpus.ts";
import { errorCode } from "./errors.ts";
import { BYTES_PER_MS } from "./wav.ts";

export const CHUNK_MS = 20;
export const PREROLL_MS = 300;
export const HANGOVER_MS = 800;
const QUIET_MS = 3000;
const MAX_TAIL_MS = 15_000;

export interface Clock {
  /** Monotonic milliseconds. */
  now(): number;
  sleepUntil(ms: number): Promise<void>;
}

export const realClock: Clock = {
  now: () => performance.now(),
  sleepUntil: async (ms) => {
    const wait = ms - performance.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  },
};

/** Time that jumps: no waiting, for the fake recogniser and tests. */
export function virtualClock(): Clock {
  let now = 0;
  return {
    now: () => now,
    sleepUntil: async (ms) => {
      // Lets whoever reads the results run before time moves.
      await new Promise((resolve) => setImmediate(resolve));
      now = Math.max(now, ms);
    },
  };
}

export interface PlannedChunk {
  /** Index of the 20 ms frame in the file. */
  frame: number;
  /** When it is sent, in ms from the start of the file. */
  dueMs: number;
}

/** The index of the frame holding the instant just before `sec`. */
export const endFrame = (sec: number) => Math.max(0, Math.ceil((sec * 1000) / CHUNK_MS - 1e-6) - 1);
export const startFrame = (sec: number) => Math.floor((sec * 1000) / CHUNK_MS + 1e-6);

/**
 * Which frames are sent and when. A frame goes out once it is complete; the padding before speech
 * is only known to be needed when speech starts, so it goes out then, at once.
 */
export function sendPlan(labels: Labels, totalFrames: number): PlannedChunk[] {
  const words = labels.utterances.flatMap((u) => u.words).sort((a, b) => a.start - b.start);
  const due = new Map<number, number>();
  const before = PREROLL_MS / CHUNK_MS;
  const after = HANGOVER_MS / CHUNK_MS;
  let until = -1;
  for (const word of words) {
    const first = startFrame(word.start);
    const last = Math.min(totalFrames - 1, endFrame(word.end) + after);
    const speaking = until >= first;
    for (let f = Math.max(0, first - before); f <= last; f++) {
      if (due.has(f)) continue;
      const frame = !speaking && f < first ? first : f;
      due.set(f, (frame + 1) * CHUNK_MS);
    }
    until = Math.max(until, last);
  }
  return [...due].sort((a, b) => a[0] - b[0]).map(([frame, dueMs]) => ({ frame, dueMs }));
}

export interface Heard {
  atMs: number;
  kind: "partial" | "final";
  text: string;
  /** A final the adapter made itself because none came (AsrResult.abandoned). */
  abandoned?: boolean;
}

export interface FileRun {
  connectMs: number;
  /** When each frame was sent, on the same clock as `results`. */
  sentAt: Map<number, number>;
  results: Heard[];
  /** A fixed code if the recogniser failed: the recording then counts for nothing. */
  failure?: string;
}

export async function runRecording(
  adapter: AsrAdapter,
  recording: Recording,
  keyterms: string[],
  clock: Clock,
): Promise<FileRun> {
  const { labels, pcm } = recording;
  const run: FileRun = { connectMs: 0, sentAt: new Map(), results: [] };
  const asked = clock.now();
  let stream: AsrStream;
  try {
    stream = await adapter.open(labels.languagePair, keyterms);
  } catch (error) {
    return { ...run, failure: errorCode(error) };
  }
  const started = clock.now();
  run.connectMs = started - asked;
  let heardAt = started;
  const reading = (async () => {
    try {
      for await (const { kind, text, abandoned } of stream.results()) {
        heardAt = clock.now();
        run.results.push({ atMs: heardAt, kind, text, ...(abandoned ? { abandoned } : {}) });
      }
    } catch (error) {
      run.failure = errorCode(error);
    }
  })();

  const frameBytes = CHUNK_MS * BYTES_PER_MS;
  try {
    for (const { frame, dueMs } of sendPlan(labels, Math.ceil(pcm.byteLength / frameBytes))) {
      await clock.sleepUntil(started + dueMs);
      if (run.failure) break;
      run.sentAt.set(frame, clock.now());
      await stream.send(pcm.subarray(frame * frameBytes, (frame + 1) * frameBytes));
    }
    const audioEnd = started + pcm.byteLength / BYTES_PER_MS;
    await clock.sleepUntil(audioEnd);
    // Late finals are the point of the latency measure: wait until the engine goes quiet.
    while (
      !run.failure &&
      clock.now() - Math.max(heardAt, audioEnd) < QUIET_MS &&
      clock.now() - audioEnd < MAX_TAIL_MS
    )
      await clock.sleepUntil(clock.now() + 100);
  } catch (error) {
    run.failure = errorCode(error);
  }
  try {
    await stream.close();
    await reading;
  } catch (error) {
    run.failure ??= errorCode(error);
  }
  return run;
}
