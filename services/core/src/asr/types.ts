// Speech recognition port (AGENTS.md 13.6). The spec names what a result carries ("partial |
// final; words with language, confidence, times") but not its fields: these are internal.
//
// One stream is one audio source. `send` takes PCM16 little-endian, 16 kHz mono, in order.
// A sentence is any number of partials followed by one final; each partial replaces the one
// before it. `results` ends on `close` and throws when the recogniser is lost for good.
import type { Language } from "@ignis/contracts";

export interface AsrWord {
  text: string;
  /** Absent when the recogniser names no language for this word. */
  language?: Language;
  confidence: number;
  /** Offsets in the audio given to this stream. */
  startMs: number;
  endMs: number;
  /** The recogniser's diarisation index, from 0, when it was asked to tell speakers apart. */
  speaker?: number;
}

export interface AsrResult {
  kind: "partial" | "final";
  text: string;
  language: Language;
  words: AsrWord[];
  /**
   * A final that is not the recogniser's: no final came in time (or the connection was lost) and
   * what had been heard ended the sentence. Its time says nothing about the recogniser's speed.
   */
  abandoned?: true;
}

export interface AsrStream {
  send(pcm16: Uint8Array): Promise<void>;
  results(): AsyncIterable<AsrResult>;
  close(): Promise<void>;
}

export interface AsrAdapter {
  open(languagePair: string, keyterms: string[]): Promise<AsrStream>;
}
