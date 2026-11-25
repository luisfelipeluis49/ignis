// Speech synthesis port (AGENTS.md 13.6, 7.11). Interface only in M0; the fake comes in M5.
import type { Language } from "@ignis/contracts";

export type VoiceId = string;

export interface TtsPort {
  /** Yields Opus frames. */
  speak(
    text: string,
    language: Language,
    voice: VoiceId,
    signal: AbortSignal,
  ): AsyncIterable<Uint8Array>;
}
