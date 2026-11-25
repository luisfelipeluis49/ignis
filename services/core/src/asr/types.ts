// Speech recognition port (AGENTS.md 13.6). The spec names what a result carries ("partial |
// final; words with language, confidence, times") but not its fields: these are internal.
import type { Language } from "@ignis/contracts";

export interface AsrWord {
  text: string;
  language: Language;
  confidence: number;
  startMs: number;
  endMs: number;
}

export interface AsrResult {
  kind: "partial" | "final";
  text: string;
  language: Language;
  words: AsrWord[];
}

export interface AsrStream {
  send(pcm16: Uint8Array): Promise<void>;
  results(): AsyncIterable<AsrResult>;
  close(): Promise<void>;
}

export interface AsrAdapter {
  open(languagePair: string, keyterms: string[]): Promise<AsrStream>;
}
