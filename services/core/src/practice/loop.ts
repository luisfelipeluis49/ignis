// The conversation of one practice (AGENTS.md 7.11, 9.3): when the person's turn ends, the model
// is streamed, each clause is synthesised as it arrives and sent down. A spoken line is one
// clause: one `ignis.speaking`, its audio, one `ignis.speaking.ended`.
//
// Everything said is held in memory only and goes with the session (8.4). Logs carry ids, codes
// and timings, never a sentence.
import type { Language } from "@ignis/contracts";
import { errorCode } from "../log.ts";
import type { PracticeLine, PracticeRequest } from "../models/types.ts";
import { ECHO_TAIL_MS, isEcho, type Spoken } from "./echo.ts";
import type { PracticeLogFields } from "./log.ts";
import { endLine, runPracticeTurn, type TurnRunnerHost } from "./loop-turn.ts";
import {
  type Clock,
  FEEDBACK_AT_MS,
  FINAL_WAIT_MS,
  HARD_STOP_MS,
  NO_END_WAIT_MS,
  type PracticeLoopOptions,
  SYNTHESIS_AHEAD,
  SYSTEM_CLOCK,
  type Turn,
} from "./loop-types.ts";
import { targetsIn } from "./scene.ts";
import type { TurnDetector } from "./turn.ts";

export {
  type Clock,
  FEEDBACK_AT_MS,
  FINAL_WAIT_MS,
  HARD_STOP_MS,
  NO_END_WAIT_MS,
  type PracticeLoopOptions,
  SYNTHESIS_AHEAD,
  SYSTEM_CLOCK,
};

/** Orchestrates turn-taking, echo filtering, time limits, and streamed TTS replies for a practice session. */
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

  /** Stops timers, aborts any active turn, and clears session text from memory. */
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
    void runPracticeTurn(this.turnHost(), turn).catch((error) => {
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
    endLine(this.turnHost(), turn, true);
    this.log({ stage: "turn", outcome, ...this.ids(turn) });
    if (this.request.phase !== "feedback" || this.over) return;
    // The feedback was cut before anybody heard it: it is still owed. Cut while heard: over.
    if (!turn.line) this.feedback = "wanted";
    else this.end("feedback");
  }

  private turnHost(): TurnRunnerHost {
    return {
      options: this.options,
      request: this.request,
      prompted: this.prompted,
      speechEndedAt: () => this.speechEndedAt,
      addSpoken: (line) => {
        this.spoken.push(line);
      },
      pruneSpoken: (now) => {
        this.spoken = this.spoken.filter(
          (line) => line.endedAt === null || now - line.endedAt <= ECHO_TAIL_MS,
        );
      },
      isCurrentTurn: (turn) => this.turn === turn,
      clearTurn: () => {
        this.turn = null;
      },
      isDetectorSpeaking: () => Boolean(this.detector?.speaking),
      end: (why) => this.end(why),
      respond: () => this.respond(),
      timed: (stage, turn, since, outcome) => this.timed(stage, turn, since, outcome),
      log: (fields) => this.log(fields),
    };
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
