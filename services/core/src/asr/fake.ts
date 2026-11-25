// Fake recogniser, for development and tests without keys. It "hears" energy: audio above a
// threshold becomes a sentence with a partial every 500 ms, final after a silence or after the
// audio stops arriving. The text only says how long the sound was. `inject` produces a final
// result directly (the dev "say" path). No audio is kept.
import type { Language } from "@ignis/contracts";
import { ResultQueue } from "./queue.ts";
import type { AsrAdapter, AsrResult, AsrStream, AsrWord } from "./types.ts";

const BYTES_PER_MS = 32;
const VOICED_RMS = 500;
export const FAKE_PARTIAL_EVERY_MS = 500;
export const FAKE_END_SILENCE_MS = 200;
/** A client that sends only speech goes quiet instead of sending silence. */
export const FAKE_IDLE_MS = 300;

function rms(pcm16: Uint8Array): number {
  const view = new DataView(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength);
  const samples = Math.floor(pcm16.byteLength / 2);
  let sum = 0;
  for (let i = 0; i < samples; i++) sum += view.getInt16(i * 2, true) ** 2;
  return samples ? Math.sqrt(sum / samples) : 0;
}

export class FakeAsrStream implements AsrStream {
  private readonly queue = new ResultQueue();
  private closed = false;
  private positionMs = 0;
  private sentence: { startMs: number; endMs: number; partials: number } | null = null;
  private silentMs = 0;
  private idle: ReturnType<typeof setTimeout> | undefined;

  async send(pcm16: Uint8Array): Promise<void> {
    if (this.closed) return;
    const ms = pcm16.byteLength / BYTES_PER_MS;
    const startMs = this.positionMs;
    this.positionMs += ms;
    clearTimeout(this.idle);
    if (rms(pcm16) >= VOICED_RMS) {
      this.silentMs = 0;
      this.sentence ??= { startMs, endMs: startMs, partials: 0 };
      this.sentence.endMs = this.positionMs;
      const heard = this.sentence.endMs - this.sentence.startMs;
      if (heard >= (this.sentence.partials + 1) * FAKE_PARTIAL_EVERY_MS) {
        this.sentence.partials++;
        this.emit("partial");
      }
    } else if (this.sentence) {
      this.silentMs += ms;
      if (this.silentMs >= FAKE_END_SILENCE_MS) this.finish();
    }
    if (this.sentence) this.idle = setTimeout(() => this.finish(), FAKE_IDLE_MS);
  }

  private emit(kind: AsrResult["kind"]): void {
    if (!this.sentence) return;
    const { startMs, endMs } = this.sentence;
    const text = `fake audio ${Math.round(endMs - startMs)} ms`;
    const word: AsrWord = { text, language: "en", confidence: 1, startMs, endMs };
    this.queue.push({ kind, text, language: "en", words: [word] });
  }

  private finish(): void {
    clearTimeout(this.idle);
    this.emit("final");
    this.sentence = null;
    this.silentMs = 0;
  }

  // The dev request carries no language, so the fake always answers "en".
  inject(text: string, language: Language = "en"): void {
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
  }

  results(): AsyncIterable<AsrResult> {
    return this.queue.read();
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.idle);
    this.sentence = null;
    this.queue.end();
  }
}

export class FakeAsr implements AsrAdapter {
  async open(_languagePair: string, _keyterms: string[]): Promise<FakeAsrStream> {
    return new FakeAsrStream();
  }
}
