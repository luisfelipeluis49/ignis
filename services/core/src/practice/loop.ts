// The conversation of one practice (AGENTS.md 7.11, 9.3): when the person's turn ends, the model
// is streamed, each clause is synthesised as it arrives and sent down. A spoken line is one
// clause: one `ignis.speaking`, its audio, one `ignis.speaking.ended`.
//
// Everything said is held in memory only and goes with the session (8.4). Logs carry ids, codes
// and timings, never a sentence.
import type { Language, ServerEvent, SPEAKING_REASONS } from "@ignis/contracts";
import type { TtsVoices } from "../config.ts";
import { errorCode } from "../log.ts";
import type { ModelPort, PracticeLine, PracticeRequest } from "../models/types.ts";
import type { TtsPort } from "../tts/types.ts";
import { Clauses } from "./clauses.ts";
import { ECHO_TAIL_MS, isEcho, type Spoken } from "./echo.ts";
import type { PracticeLog, PracticeLogFields } from "./log.ts";
import { targetsIn } from "./scene.ts";
import type { TurnDetector, TurnEvents } from "./turn.ts";

const REASON: (typeof SPEAKING_REASONS)[number] = "practice";
const FRAME_MS = 20;
/** How many clauses are synthesised beyond the one being spoken. */
export const SYNTHESIS_AHEAD = 2;
/** How far ahead of real time audio is sent. */
const LEAD_MS = 300;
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

class Queue<T> {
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

interface Clause {
  text: string;
  frames: Queue<Uint8Array>;
  synthesise(): void;
}

interface Turn {
  readonly controller: AbortController;
  /** Its history line, once something of it was announced. */
  line: PracticeLine | null;
  /** The line being spoken now. */
  open: Spoken | null;
  readonly segment: string | undefined;
}

const sleep = (ms: number, signal: AbortSignal) =>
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

export class PracticeLoop {
  private readonly options: PracticeLoopOptions;
  private readonly request: PracticeRequest;
  /** Target words Ignis said: saying one afterwards is not recalling it (7.4). */
  private readonly prompted: Set<string>;
  private detector: TurnDetector | null;
  private turn: Turn | null = null;
  private spoken: Spoken[] = [];
  /** The person said something, or a reply was cancelled, and no reply has started. */
  private pending = false;
  private partialOpen = false;
  private turnOver = false;
  private finalSinceSpeech = false;
  private feedback: "no" | "wanted" | "given" = "no";
  private segment: string | undefined;
  private speechEndedAt: number | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private over = false;
  private limits: (() => void)[] = [];

  constructor(options: PracticeLoopOptions) {
    this.options = options;
    this.request = options.request;
    this.prompted = options.prompted ?? new Set();
    this.detector =
      options.detector?.({
        speechStarted: () => this.speechStarted(),
        turnEnded: (speechEndAt, askMs) => this.turnEnded(speechEndAt, askMs),
        failed: () => {
          this.log({ stage: "end_of_turn", outcome: "detector_failed" });
          this.detector = null;
          if (this.pending) this.respond();
        },
      }) ?? null;
  }

  /** The lines of the session so far, in memory only. */
  get history(): readonly PracticeLine[] {
    return this.request.history;
  }

  /** The opening line, and the scene's limits of 7.5. */
  start(): void {
    const { clock = SYSTEM_CLOCK, startedAt = clock.now() } = this.options;
    const left = (at: number) => Math.max(0, startedAt + at - clock.now());
    this.limits = [clock.after(left(HARD_STOP_MS), () => this.end("time"))];
    // Back after minute four: no scene to resume, only its end.
    if (!left(FEEDBACK_AT_MS)) {
      this.giveFeedback();
      return;
    }
    this.limits.push(clock.after(left(FEEDBACK_AT_MS), () => this.giveFeedback()));
    this.pending = true;
    this.respond();
  }

  /** The decoded microphone, for the turn detector. */
  hear(pcm16: Uint8Array): void {
    this.detector?.push(pcm16);
  }

  /** A partial transcript: the sentence is not finished. */
  partial(): void {
    this.partialOpen = true;
  }

  /**
   * A final transcript. `turnOver` when nothing else is coming. Returns null for what is not the
   * person's (Ignis's echo, or after the end); otherwise the target words they said by
   * themselves: those Ignis has not said anywhere in the session (7.4).
   */
  final(
    text: string,
    segment_id: string,
    turnOver = false,
    language: Language = this.request.learning_language,
  ): { recalled: string[] } | null {
    if (this.closed) return null;
    this.partialOpen = false;
    if (isEcho(text, this.spoken, Date.now())) {
      this.log({ stage: "echo", segment_id, outcome: "dropped" });
      return null;
    }
    const recalled = this.recalled(text, language);
    // Said during the feedback: it is theirs, but nothing answers it.
    if (this.feedback === "given") return { recalled };
    const ended = this.speechEndedAt;
    this.log({
      stage: "asr_final",
      segment_id,
      ...(ended === undefined ? {} : { ms: Math.round(performance.now() - ended) }),
    });
    // A reply nobody has heard yet is stale: this sentence joins the one it was answering.
    if (this.turn && !this.turn.line) this.cancel("folded");
    this.request.history.push({ role: "learner", text });
    this.segment = segment_id;
    this.pending = true;
    this.finalSinceSpeech = true;
    if (turnOver || !this.detector || this.turnOver) this.respond();
    else this.arm(this.options.noEndWaitMs ?? NO_END_WAIT_MS);
    return { recalled };
  }

  private recalled(text: string, language: Language): string[] {
    const { targets, learning_language, said_targets } = this.request;
    if (language !== learning_language) return [];
    const recalled = targetsIn(text, targets).filter((word) => !this.prompted.has(word));
    this.request.said_targets = [...new Set([...said_targets, ...recalled])];
    return recalled;
  }

  /**
   * The person talked over Ignis's voice (13.1). A reply of which nothing was heard is not
   * thrown away: it is folded, and what they said last is still answered.
   */
  interrupt(): void {
    if (this.closed || !this.turn) return;
    const unheard = !this.turn.line;
    this.cancel(unheard ? "folded" : "interrupted");
    if (unheard) this.pending = true;
    // Feedback that nobody heard is still owed.
    if (this.feedback === "wanted") {
      if (!this.detector?.speaking) this.respond();
    } else if (unheard) this.arm(this.options.finalWaitMs ?? FINAL_WAIT_MS);
  }

  /** The scene is over: the spoken feedback is the next and last line. */
  giveFeedback(): void {
    if (this.closed || this.feedback !== "no") return;
    this.feedback = "wanted";
    if (this.turn && !this.turn.line) this.cancel("folded");
    // Not over the person: the end of their turn brings it.
    if (!this.detector?.speaking) this.respond();
  }

  private end(why: "feedback" | "time"): void {
    if (this.closed || this.over) return;
    this.over = true;
    // A line still playing is cut.
    if (why === "time") this.cancel("interrupted");
    this.options.ended?.(why);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    for (const cancel of this.limits) cancel();
    this.turn?.controller.abort();
    this.turn = null;
    this.detector?.close();
    this.spoken = [];
    this.request.history = [];
  }

  private speechStarted(): void {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.turnOver = false;
    this.finalSinceSpeech = false;
    this.speechEndedAt = undefined;
    // Still thinking while the person goes on: answer all of it later.
    if (this.turn && !this.turn.line) {
      this.cancel("folded");
      this.pending = true;
    }
  }

  private turnEnded(speechEndAt: number, askMs: number | null): void {
    if (this.closed) return;
    this.turnOver = true;
    this.speechEndedAt = speechEndAt;
    if (askMs !== null) this.log({ stage: "smart_turn", ms: askMs });
    this.log({
      stage: "end_of_turn",
      outcome: askMs === null ? "silence" : "smart_turn",
      ms: Math.round(performance.now() - speechEndAt),
    });
    if (this.pending && this.finalSinceSpeech && !this.partialOpen) this.respond();
    else this.arm(this.options.finalWaitMs ?? FINAL_WAIT_MS);
  }

  private arm(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.detector?.speaking) this.arm(ms);
      else this.respond();
    }, ms);
  }

  private respond(): void {
    clearTimeout(this.timer);
    // A line being spoken finishes first; its end calls this again.
    if (this.closed || this.turn || this.feedback === "given") return;
    const feedback = this.feedback === "wanted";
    if (!this.pending && !feedback) return;
    this.pending = false;
    if (feedback) {
      this.feedback = "given";
      this.request.phase = "feedback";
    }
    const turn: Turn = {
      controller: new AbortController(),
      line: null,
      open: null,
      segment: this.segment,
    };
    this.turn = turn;
    void this.run(turn).catch((error) => {
      this.log({ stage: "turn", outcome: errorCode(error) });
    });
  }

  private cancel(outcome: "interrupted" | "folded"): void {
    const turn = this.turn;
    if (!turn) return;
    this.turn = null;
    // No packet leaves after this: the sender looks at the signal before each one.
    turn.controller.abort();
    if (turn.line) turn.line.interrupted = true;
    this.endLine(turn, true);
    this.log({ stage: "turn", outcome, ...this.ids(turn) });
    if (this.request.phase !== "feedback" || this.over) return;
    // The feedback was cut before anybody heard it: it is still owed. Cut while heard: over.
    if (!turn.line) this.feedback = "wanted";
    else this.end("feedback");
  }

  private async run(turn: Turn): Promise<void> {
    const { model, tts, voices, emit } = this.options;
    const { signal } = turn.controller;
    const started = performance.now();
    const feedback = this.request.phase === "feedback";
    // D-034: the feedback is in the person's own language.
    const language: Language = feedback
      ? this.request.native_language
      : this.request.learning_language;
    const clauses = new Queue<Clause>();
    let first = true;
    const made: Clause[] = [];
    let synthesising = 0;
    let current = 0;
    // A cut reply must not have paid for speech nobody was going to hear.
    const ahead = () => {
      while (!signal.aborted && synthesising <= current + SYNTHESIS_AHEAD) {
        const clause = made[synthesising];
        if (!clause) return;
        synthesising++;
        clause.synthesise();
      }
    };
    const speak = (text: string) => {
      if (first) this.timed("model_first_clause", turn, started);
      first = false;
      const frames = new Queue<Uint8Array>();
      const synthesise = () => {
        const asked = performance.now();
        void (async () => {
          const voice = voices[language];
          if (!voice) throw new Error("no_voice");
          let heard = false;
          for await (const frame of tts.speak(text, language, voice, signal)) {
            if (!heard) this.timed("tts_first_audio", turn, asked);
            heard = true;
            frames.push(frame);
          }
          frames.end();
        })().catch((error) => frames.end(error));
      };
      const clause = { text, frames, synthesise };
      made.push(clause);
      clauses.push(clause);
      ahead();
    };

    let modelFailed = false;
    void (async () => {
      const splitter = new Clauses();
      const request = { ...this.request, history: this.request.history.map((l) => ({ ...l })) };
      for await (const piece of model.practiceTurn(request, signal))
        for (const clause of splitter.push(piece)) speak(clause);
      for (const clause of splitter.flush()) speak(clause);
      clauses.end();
    })().catch((error) => {
      modelFailed = true;
      clauses.end(error);
    });

    try {
      for (;;) {
        const clause = await clauses.next(signal);
        if (!clause) break;
        await this.say(turn, clause, language, started);
        current++;
        ahead();
      }
      if (signal.aborted) return;
      this.timed("turn", turn, started, "done");
    } catch {
      if (signal.aborted) return;
      const code = modelFailed ? "model_unavailable" : "tts_unavailable";
      this.timed("turn", turn, started, code);
      turn.controller.abort();
      if (turn.line) turn.line.interrupted = true;
      this.endLine(turn, true);
      emit({
        type: "error",
        payload: {
          code,
          message: modelFailed ? "the model did not answer" : "speech synthesis is not available",
        },
      });
    }
    if (this.turn !== turn) return;
    this.turn = null;
    if (feedback) {
      this.end("feedback");
      return;
    }
    // What was said meanwhile is answered now, unless the person is still talking.
    if (!this.detector?.speaking) this.respond();
  }

  private async say(
    turn: Turn,
    clause: Clause,
    language: Language,
    started: number,
  ): Promise<void> {
    const { emit, audio, frameMs = FRAME_MS } = this.options;
    const { signal } = turn.controller;
    let frame = await clause.frames.next(signal);
    if (!frame) return;
    emit({ type: "ignis.speaking", payload: { text: clause.text, language, reason: REASON } });
    if (!turn.line) {
      turn.line = { role: "ignis", text: clause.text };
      this.request.history.push(turn.line);
      this.timed("first_audio", turn, this.speechEndedAt ?? started);
    } else turn.line.text += ` ${clause.text}`;
    this.noteSaid(turn, turn.line.text);
    turn.open = { text: clause.text, endedAt: null };
    this.spoken.push(turn.open);
    const playing = performance.now();
    const until = (ms: number) => sleep(playing + ms - performance.now(), signal);
    for (let count = 0; frame; count++) {
      await until(count * frameMs - (frameMs ? LEAD_MS : 0));
      if (signal.aborted) return;
      audio(frame);
      frame = await clause.frames.next(signal);
      // The end is announced when the audio has had time to play, so that an interrupt finds it.
      if (!frame) await until((count + 1) * frameMs);
    }
    if (!signal.aborted) this.endLine(turn, false);
  }

  /** In the scene Ignis never says a target first (7.5): when it does, that is logged. */
  private noteSaid(turn: Turn, text: string): void {
    const { targets, said_targets, phase } = this.request;
    for (const word of targetsIn(text, targets)) {
      if (this.prompted.has(word)) continue;
      this.prompted.add(word);
      // The feedback offers unused words as examples (7.5): that is not a leak.
      if (phase === "scene" && !said_targets.includes(word))
        this.log({ stage: "target_leak", ...this.ids(turn) });
    }
  }

  private endLine(turn: Turn, interrupted: boolean): void {
    if (!turn.open) return;
    const now = Date.now();
    turn.open.endedAt = now;
    turn.open = null;
    this.spoken = this.spoken.filter(
      (line) => line.endedAt === null || now - line.endedAt <= ECHO_TAIL_MS,
    );
    this.options.emit({
      type: "ignis.speaking.ended",
      payload: { reason: REASON, interrupted },
    });
  }

  private ids(turn: Turn) {
    return turn.segment ? { segment_id: turn.segment } : {};
  }

  private timed(
    stage: NonNullable<PracticeLogFields["stage"]>,
    turn: Turn,
    since: number,
    outcome?: string,
  ): void {
    const ms = Math.round(performance.now() - since);
    this.log({ stage, ms, ...this.ids(turn), ...(outcome ? { outcome } : {}) });
  }

  private log(fields: PracticeLogFields): void {
    this.options.log("practice_stage", { session_id: this.request.session_id, ...fields });
  }
}
