// Turn streaming, TTS clause pipelining, and audio frame playback for PracticeLoop.
import type { Language } from "@ignis/contracts";
import { Clauses } from "./clauses.ts";
import type { Spoken } from "./echo.ts";
import type { PracticeLogFields } from "./log.ts";
import {
  type Clause,
  FRAME_MS,
  LEAD_MS,
  type PracticeLoopOptions,
  Queue,
  REASON,
  SYNTHESIS_AHEAD,
  sleep,
  type Turn,
} from "./loop-types.ts";
import { targetsIn } from "./scene.ts";

export interface TurnRunnerHost {
  readonly options: PracticeLoopOptions;
  readonly request: PracticeLoopOptions["request"];
  readonly prompted: Set<string>;
  speechEndedAt(): number | undefined;
  addSpoken(line: Spoken): void;
  pruneSpoken(now: number): void;
  isCurrentTurn(turn: Turn): boolean;
  clearTurn(): void;
  isDetectorSpeaking(): boolean;
  end(why: "feedback" | "time"): void;
  respond(): void;
  timed(
    stage: NonNullable<PracticeLogFields["stage"]>,
    turn: Turn,
    since: number,
    outcome?: string,
  ): void;
  log(fields: PracticeLogFields): void;
}

/** Closes the active spoken clause and emits `ignis.speaking.ended`. */
export function endLine(host: TurnRunnerHost, turn: Turn, interrupted: boolean): void {
  if (!turn.open) return;
  const now = Date.now();
  turn.open.endedAt = now;
  turn.open = null;
  host.pruneSpoken(now);
  host.options.emit({
    type: "ignis.speaking.ended",
    payload: { reason: REASON, interrupted },
  });
}

/** In the scene Ignis never says a target first (7.5): when it does, that is logged. */
function noteSaid(host: TurnRunnerHost, turn: Turn, text: string): void {
  const { targets, said_targets, phase } = host.request;
  for (const word of targetsIn(text, targets)) {
    if (host.prompted.has(word)) continue;
    host.prompted.add(word);
    // The feedback offers unused words as examples (7.5): that is not a leak.
    if (phase === "scene" && !said_targets.includes(word))
      host.log({ stage: "target_leak", ...(turn.segment ? { segment_id: turn.segment } : {}) });
  }
}

async function sayClause(
  host: TurnRunnerHost,
  turn: Turn,
  clause: Clause,
  language: Language,
  started: number,
): Promise<void> {
  const { emit, audio, frameMs = FRAME_MS } = host.options;
  const { signal } = turn.controller;
  let frame = await clause.frames.next(signal);
  if (!frame) return;
  emit({ type: "ignis.speaking", payload: { text: clause.text, language, reason: REASON } });
  if (!turn.line) {
    turn.line = { role: "ignis", text: clause.text };
    host.request.history.push(turn.line);
    host.timed("first_audio", turn, host.speechEndedAt() ?? started);
  } else turn.line.text += ` ${clause.text}`;
  noteSaid(host, turn, turn.line.text);
  turn.open = { text: clause.text, endedAt: null };
  host.addSpoken(turn.open);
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
  if (!signal.aborted) endLine(host, turn, false);
}

/** Streams a practice turn from the model, synthesises clauses ahead, and plays each clause. */
export async function runPracticeTurn(host: TurnRunnerHost, turn: Turn): Promise<void> {
  const { model, tts, voices, emit } = host.options;
  const { signal } = turn.controller;
  const started = performance.now();
  const feedback = host.request.phase === "feedback";
  // D-034: the feedback is in the person's own language.
  const language: Language = feedback
    ? host.request.native_language
    : host.request.learning_language;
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
    if (first) host.timed("model_first_clause", turn, started);
    first = false;
    const frames = new Queue<Uint8Array>();
    const synthesise = () => {
      const asked = performance.now();
      void (async () => {
        const voice = voices[language];
        if (!voice) throw new Error("no_voice");
        let heard = false;
        for await (const frame of tts.speak(text, language, voice, signal)) {
          if (!heard) host.timed("tts_first_audio", turn, asked);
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
    const request = { ...host.request, history: host.request.history.map((l) => ({ ...l })) };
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
      await sayClause(host, turn, clause, language, started);
      current++;
      ahead();
    }
    if (signal.aborted) return;
    host.timed("turn", turn, started, "done");
  } catch {
    if (signal.aborted) return;
    const code = modelFailed ? "model_unavailable" : "tts_unavailable";
    host.timed("turn", turn, started, code);
    turn.controller.abort();
    if (turn.line) turn.line.interrupted = true;
    endLine(host, turn, true);
    emit({
      type: "error",
      payload: {
        code,
        message: modelFailed ? "the model did not answer" : "speech synthesis is not available",
      },
    });
  }
  if (!host.isCurrentTurn(turn)) return;
  host.clearTurn();
  if (feedback) {
    host.end("feedback");
    return;
  }
  // What was said meanwhile is answered now, unless the person is still talking.
  if (!host.isDetectorSpeaking()) host.respond();
}
