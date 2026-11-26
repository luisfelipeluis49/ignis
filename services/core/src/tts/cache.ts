// Audio of asked words (7.8, 7.11), cached by (text, language, voice). Only asked words go
// through here: what is said in practice is someone's own and is never kept. In memory only.
import type { Language } from "@ignis/contracts";
import type { TtsVoices } from "../config.ts";
import { CONCEPTS } from "../intelligence/data/concepts.ts";
import { TtsError, type TtsPort } from "./types.ts";

/** What is said for an answer: a word or short expression twice, a sentence once. */
export function askedWordText(expression: string): string {
  const text = expression.trim();
  const words = text.split(/\s+/).length;
  if (words > 3 || (words > 1 && /[.!?]$/.test(text))) return text;
  const word = text.replace(/[.!?]+$/, "");
  return `${word}. ${word}.`;
}

/** The first form of each common work word of a language: what an answer would say. */
export function commonWords(language: Language): string[] {
  const words = CONCEPTS.map((concept) => concept[language]?.split("|")[0]);
  return [...new Set(words.filter((word): word is string => Boolean(word)))];
}

export class AskedWordAudio {
  private readonly entries = new Map<string, Uint8Array[]>();
  private readonly tts: TtsPort;
  private readonly voices: TtsVoices;
  private readonly maxEntries: number;

  constructor(tts: TtsPort, voices: TtsVoices, maxEntries = 2000) {
    this.tts = tts;
    this.voices = voices;
    this.maxEntries = maxEntries;
  }

  async *speak(
    expression: string,
    language: Language,
    signal: AbortSignal,
  ): AsyncGenerator<Uint8Array> {
    const voice = this.voices[language];
    if (!voice) throw new TtsError("unsupported_language");
    const text = askedWordText(expression);
    const key = JSON.stringify([text, language, voice]);
    const cached = this.entries.get(key);
    if (cached) {
      // Moved to the end: the least recently used is the first to go.
      this.entries.delete(key);
      this.entries.set(key, cached);
      for (const frame of cached) {
        signal.throwIfAborted();
        yield frame;
      }
      return;
    }
    const frames: Uint8Array[] = [];
    for await (const frame of this.tts.speak(text, language, voice, signal)) {
      frames.push(frame);
      yield frame;
    }
    // Reached only when the synthesis completed: a cut-off word is never kept.
    this.entries.set(key, frames);
    const [oldest] = this.entries.keys();
    if (this.entries.size > this.maxEntries && oldest !== undefined) this.entries.delete(oldest);
  }

  has(language: Language): boolean {
    return this.voices[language] !== undefined;
  }

  /**
   * A line said once, as it is: an interpreted sentence, which is somebody's own, or Ignis's
   * greeting and confirmation. Never kept.
   */
  once(text: string, language: Language, signal: AbortSignal): AsyncIterable<Uint8Array> {
    const voice = this.voices[language];
    if (!voice) throw new TtsError("unsupported_language");
    return this.tts.speak(text, language, voice, signal);
  }

  /**
   * Synthesises the common lexicon words ahead of time, one at a time (the company glossary
   * joins in M6). It costs money with a real engine, so nothing calls it by itself. It gives
   * up after three failures in a row.
   */
  async presynthesise(
    signal: AbortSignal,
    wordsOf: (language: Language) => string[] = commonWords,
  ): Promise<{ done: number; failed: number }> {
    let done = 0;
    let failed = 0;
    let inRow = 0;
    for (const language of Object.keys(this.voices) as Language[])
      for (const word of wordsOf(language)) {
        // A full cache would only push out what was just made.
        if (signal.aborted || this.entries.size >= this.maxEntries || inRow >= 3)
          return { done, failed };
        try {
          for await (const _frame of this.speak(word, language, signal));
          done++;
          inRow = 0;
        } catch {
          if (signal.aborted) return { done, failed };
          failed++;
          inRow++;
        }
      }
    return { done, failed };
  }
}
