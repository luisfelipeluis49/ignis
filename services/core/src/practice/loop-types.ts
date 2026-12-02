// Shared constants, clock, queue, and turn types for the practice conversation loop (AGENTS.md 7.11, 9.3).
import type { ServerEvent, SPEAKING_REASONS } from "@ignis/contracts";
import type { TtsVoices } from "../config.ts";
import type { ModelPort, PracticeLine, PracticeRequest } from "../models/types.ts";
import type { TtsPort } from "../tts/types.ts";
import type { Spoken } from "./echo.ts";
import type { PracticeLog } from "./log.ts";
import type { TurnDetector, TurnEvents } from "./turn.ts";

export const REASON: (typeof SPEAKING_REASONS)[number] = "practice";
export const FRAME_MS = 20;
/** How many clauses are synthesised beyond the one being spoken. */
export const SYNTHESIS_AHEAD = 2;
/** How far ahead of real time audio is sent. */
export const LEAD_MS = 300;
/** After the turn ended, how long the recogniser's final is awaited. */
export const FINAL_WAIT_MS = 1500;
/** A final the detector never closed (a quiet voice) is answered after this. */
export const NO_END_WAIT_MS = 3500;
/** From here the scene ends with the spoken feedback (7.5). */
export const FEEDBACK_AT_MS = 4 * 60_000;
/** Nothing is said after this. */
export const HARD_STOP_MS = 7 * 60_000;

/** The clock of the scene's two limits. */
export interface Clock {
  now(): number;
  /** Returns what cancels it. */
  after(ms: number, run: () => void): () => void;
}

export const SYSTEM_CLOCK: Clock = {
  now: Date.now,
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

export interface PracticeLoopOptions {
  /** The request of the opening line; the loop changes its history and phase. */
  request: PracticeRequest;
  model: ModelPort;
  tts: TtsPort;
  voices: TtsVoices;
  emit(event: Pick<ServerEvent, "type" | "payload">): void;
  /** One Opus packet of Ignis's voice. */
  audio(packet: Uint8Array): void;
  log: PracticeLog;
  /** Without one (the fake), every final transcript ends a turn. */
  detector?: (events: TurnEvents) => TurnDetector;
  /** Time one packet takes to play; 0 sends as fast as it is made. */
  frameMs?: number;
  finalWaitMs?: number;
  noEndWaitMs?: number;
  clock?: Clock;
  /** When the scene first started, by `clock`; now when absent. */
  startedAt?: number;
  /** The targets Ignis has said in this session; handed in again to a reconnected one. */
  prompted?: Set<string>;
  /** Called once, when the feedback is over or the time is up: the session ends. */
  ended?: (why: "feedback" | "time") => void;
}

/** Single-consumer async queue with abort support for streaming clauses and Opus frames. */
export class Queue<T> {
  private readonly items: T[] = [];
  private done = false;
  private failure: unknown;
  private wake: (() => void) | undefined;

  push(item: T): void {
    this.items.push(item);
    this.wake?.();
  }

  end(failure?: unknown): void {
    this.done = true;
    this.failure ??= failure;
    this.wake?.();
  }

  /** The next item, or undefined at the end or on abort. */
  async next(signal: AbortSignal): Promise<T | undefined> {
    for (;;) {
      if (signal.aborted) return undefined;
      if (this.items.length) return this.items.shift();
      if (this.failure !== undefined) throw this.failure;
      if (this.done) return undefined;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    }
  }
}

export interface Clause {
  text: string;
  frames: Queue<Uint8Array>;
  synthesise(): void;
}

export interface Turn {
  readonly controller: AbortController;
  /** Its history line, once something of it was announced. */
  line: PracticeLine | null;
  /** The line being spoken now. */
  open: Spoken | null;
  readonly segment: string | undefined;
}

/** Waits `ms` milliseconds unless `signal` aborts first. */
export const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise<void>((resolve) => {
    if (ms <= 0 || signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
