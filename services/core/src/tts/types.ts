// Speech synthesis port (AGENTS.md 13.6, 7.11).
import type { Language } from "@ignis/contracts";

export type VoiceId = string;

export interface TtsPort {
  /**
   * Yields Opus packets, 16 kHz mono, 20 ms each. Ends only when the whole text was spoken:
   * it throws on failure, and throws the signal's reason when aborted.
   */
  speak(
    text: string,
    language: Language,
    voice: VoiceId,
    signal: AbortSignal,
  ): AsyncIterable<Uint8Array>;
}

/** A fixed code, never the text or what the vendor said about it. */
export class TtsError extends Error {
  override name = "TtsError";
  readonly code: "unsupported_language" | "refused" | "unreachable" | "bad_audio";
  readonly status: number | undefined;

  constructor(code: TtsError["code"], status?: number) {
    super(`speech synthesis failed: ${code}`);
    this.code = code;
    this.status = status;
  }
}
