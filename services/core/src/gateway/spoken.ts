// Asked words said aloud on a meeting socket (AGENTS.md 7.8, D-033): `ignis.speaking`, the audio
// as down frames, `ignis.speaking.ended`. The server always sends it; the app plays it only if
// the person asked for that. One word at a time, so that two never interleave.
import type { Language, ServerEvent } from "@ignis/contracts";
import { errorCode } from "../log.ts";
import { type AskedWordAudio, askedWordText } from "../tts/cache.ts";

const REASON = "asked_word" as const;
/** Words waiting behind the one being said. */
const MAX_WAITING = 3;

export interface SpokenContext {
  audio: AskedWordAudio;
  emit(event: Pick<ServerEvent, "type" | "payload">): void;
  /** One Opus packet. */
  frame(packet: Uint8Array): void;
  failed(code: string): void;
}

interface Word {
  expression: string;
  language: Language;
}

export class SpokenWords {
  private readonly context: SpokenContext;
  private waiting: Word[] = [];
  private speaking: { controller: AbortController; open: boolean } | null = null;

  constructor(context: SpokenContext) {
    this.context = context;
  }

  /** Returns at once: nothing waits for the audio. */
  say(expression: string, language: Language): void {
    this.waiting.push({ expression, language });
    if (this.waiting.length > MAX_WAITING) this.waiting.shift();
    if (!this.speaking) void this.next();
  }

  /** Stops what is being said and forgets what waits. */
  interrupt(): void {
    this.waiting = [];
    const current = this.speaking;
    this.speaking = null;
    current?.controller.abort();
    if (current?.open) this.end(true);
  }

  private async next(): Promise<void> {
    const word = this.waiting.shift();
    if (!word) return;
    const current = { controller: new AbortController(), open: false };
    this.speaking = current;
    const { audio, emit, frame, failed } = this.context;
    const { signal } = current.controller;
    const { expression, language } = word;
    try {
      for await (const packet of audio.speak(expression, language, signal)) {
        if (signal.aborted) return;
        // Announced with the first packet: a synthesis that fails says nothing.
        if (!current.open) {
          current.open = true;
          const text = askedWordText(expression);
          emit({ type: "ignis.speaking", payload: { text, language, reason: REASON } });
        }
        frame(packet);
      }
      if (signal.aborted) return;
      if (current.open) this.end(false);
    } catch (error) {
      if (signal.aborted) return;
      failed(errorCode(error));
      if (current.open) this.end(true);
    }
    if (this.speaking !== current) return;
    this.speaking = null;
    await this.next();
  }

  private end(interrupted: boolean): void {
    this.context.emit({ type: "ignis.speaking.ended", payload: { reason: REASON, interrupted } });
  }
}
