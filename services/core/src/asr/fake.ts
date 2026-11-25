// Fake recogniser: ignores audio; `inject` produces a final result (the dev "say" path).
import type { Language } from "@ignis/contracts";
import type { AsrAdapter, AsrResult, AsrStream } from "./types.ts";

export class FakeAsrStream implements AsrStream {
  private queue: AsrResult[] = [];
  private wake: (() => void) | undefined;
  private closed = false;

  // The audio is dropped at once: nothing is kept.
  async send(_pcm16: Uint8Array): Promise<void> {}

  // The dev request carries no language, so the fake always answers "en".
  inject(text: string, language: Language = "en"): void {
    if (this.closed) return;
    const words = text
      .split(/\s+/)
      .filter(Boolean)
      .map((word, i) => ({
        text: word,
        language,
        confidence: 1,
        startMs: i * 300,
        endMs: (i + 1) * 300,
      }));
    this.queue.push({ kind: "final", text, language, words });
    this.wake?.();
  }

  async *results(): AsyncGenerator<AsrResult> {
    while (!this.closed) {
      const next = this.queue.shift();
      if (next) {
        yield next;
        continue;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.queue = [];
    this.wake?.();
  }
}

export class FakeAsr implements AsrAdapter {
  async open(_languagePair: string, _keyterms: string[]): Promise<FakeAsrStream> {
    return new FakeAsrStream();
  }
}
