// What Ignis says aloud on a socket (AGENTS.md 7.8, 7.9, 7.11, D-033): `ignis.speaking`, the audio
// as down frames, `ignis.speaking.ended`. On a desktop meeting the server always sends asked
// words and the app plays them only if the person asked for that; a room device plays all it
// gets. One line at a time, so that two never interleave.
import type { Language, ServerEvent, SpeakingReason } from "@ignis/contracts";
import { errorCode } from "../log.ts";
import { type AskedWordAudio, askedWordText } from "../tts/cache.ts";

/** Asked words waiting behind the line being said. */
const MAX_WAITING_WORDS = 3;
/** Interpreted sentences and the like. */
const MAX_WAITING_LINES = 8;

export interface SpokenContext {
  audio: AskedWordAudio;
  emit(event: Pick<ServerEvent, "type" | "payload">): void;
  /** One Opus packet. */
  frame(packet: Uint8Array): void;
  failed(code: string): void;
}

interface Line {
  text: string;
  language: Language;
  reason: SpeakingReason;
}

export class SpokenWords {
  private readonly context: SpokenContext;
  private waiting: Line[] = [];
  private speaking: { controller: AbortController; open: SpeakingReason | null } | null = null;

  constructor(context: SpokenContext) {
    this.context = context;
  }

  /** An asked word. Returns at once: nothing waits for the audio. */
  say(expression: string, language: Language): void {
    this.queue({ text: expression, language, reason: "asked_word" });
  }

  /** Any other line, said once as it is. */
  line(text: string, language: Language, reason: SpeakingReason): void {
    this.queue({ text, language, reason });
  }

  private queue(line: Line): void {
    this.waiting.push(line);
    const max = line.reason === "asked_word" ? MAX_WAITING_WORDS : MAX_WAITING_LINES;
    if (this.waiting.length > max) this.waiting.shift();
    if (!this.speaking) void this.next();
  }

  /** Stops what is being said and forgets what waits. */
  interrupt(): void {
    this.waiting = [];
    const current = this.speaking;
    this.speaking = null;
    current?.controller.abort();
    if (current?.open) this.end(current.open, true);
  }

  private async next(): Promise<void> {
    const line = this.waiting.shift();
    if (!line) return;
    const current = { controller: new AbortController(), open: null as SpeakingReason | null };
    this.speaking = current;
    const { audio, emit, frame, failed } = this.context;
    const { signal } = current.controller;
    const { text, language, reason } = line;
    const asked = reason === "asked_word";
    try {
      const packets = asked
        ? audio.speak(text, language, signal)
        : audio.once(text, language, signal);
      for await (const packet of packets) {
        if (signal.aborted) return;
        // Announced with the first packet: a synthesis that fails says nothing.
        if (!current.open) {
          current.open = reason;
          const said = asked ? askedWordText(text) : text;
          emit({ type: "ignis.speaking", payload: { text: said, language, reason } });
        }
        frame(packet);
      }
      if (signal.aborted) return;
      if (current.open) this.end(reason, false);
    } catch (error) {
      if (signal.aborted) return;
      failed(errorCode(error));
      if (current.open) this.end(reason, true);
    }
    if (this.speaking !== current) return;
    this.speaking = null;
    await this.next();
  }

  private end(reason: SpeakingReason, interrupted: boolean): void {
    this.context.emit({ type: "ignis.speaking.ended", payload: { reason, interrupted } });
  }
}
