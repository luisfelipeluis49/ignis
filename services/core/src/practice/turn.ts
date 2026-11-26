// When the person's turn ends (AGENTS.md 7.11, 10.5): Silero VAD says whether they are speaking,
// and after a short silence Smart Turn says whether they have finished. Clients send only speech,
// so audio that stops arriving counts as silence.
import { TURN_SAMPLES } from "./features.ts";
import { VAD_CONTEXT, VAD_STATE, VAD_WINDOW, VoiceBusyError, type VoiceModels } from "./voice.ts";

const WINDOW_MS = VAD_WINDOW / 16;
const SPEECH = 0.5;
/** Silence after which Smart Turn is asked. */
export const ASK_AFTER_MS = 200;
const COMPLETE = 0.5;
/** Silence that ends a turn whatever Smart Turn said (pipecat's default). */
export const END_AFTER_MS = 3000;
/** No audio for this long counts as silence. */
const GAP_MS = ASK_AFTER_MS;
/** Audio of one session waiting for the models: 500 ms. What comes beyond it is not looked at. */
export const MAX_BACKLOG = 8000;
/** Samples kept from before the speech was noticed. */
const PRE_ROLL = 8000;

export interface TurnEvents {
  speechStarted(): void;
  /**
   * `speechEndAt` is when the last speech arrived (performance.now()); `askMs` the time Smart
   * Turn took, when it ended the turn.
   */
  turnEnded(speechEndAt: number, askMs: number | null): void;
  /** A model call failed: the caller stops relying on this detector. */
  failed(): void;
}

export interface TurnDetector {
  readonly speaking: boolean;
  /** PCM16 little-endian, 16 kHz mono, in order. */
  push(pcm16: Uint8Array): void;
  close(): void;
}

export class SmartTurnDetector implements TurnDetector {
  speaking = false;
  private readonly models: VoiceModels;
  private readonly events: TurnEvents;
  private readonly gapMs: number;
  private state: Float32Array = new Float32Array(VAD_STATE);
  /** The context in front and the window being filled. */
  private readonly window = new Float32Array(VAD_CONTEXT + VAD_WINDOW);
  private filled = 0;
  private audio: Float32Array[] = [];
  private length = 0;
  private silenceMs = 0;
  private asked = false;
  private chain: Promise<void> = Promise.resolve();
  private backlog = 0;
  private gap: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  /** When audio last arrived or silence was last made up. */
  private fedAt = 0;
  private lastSpeechAt = 0;

  constructor(models: VoiceModels, events: TurnEvents, gapMs = GAP_MS) {
    this.models = models;
    this.events = events;
    this.gapMs = gapMs;
  }

  push(pcm16: Uint8Array): void {
    if (this.closed) return;
    const view = new DataView(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength);
    const samples = new Float32Array(Math.floor(pcm16.byteLength / 2));
    for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
    clearTimeout(this.gap);
    this.fedAt = performance.now();
    this.feed(samples, this.fedAt);
    this.watch(this.gapMs);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.gap);
    this.audio = [];
  }

  /** Settles when everything pushed so far has been looked at. */
  idle(): Promise<void> {
    return this.chain;
  }

  private watch(ms: number): void {
    clearTimeout(this.gap);
    this.gap = setTimeout(() => {
      void this.chain.then(() => {
        if (this.closed || !this.speaking) return;
        // As much silence as has really passed, again for as long as the turn is open.
        const now = performance.now();
        this.feed(new Float32Array(Math.round((now - this.fedAt) * 16)), now);
        this.fedAt = now;
        this.watch(4 * WINDOW_MS);
      });
    }, ms);
  }

  private feed(all: Float32Array, at: number): void {
    // Models slower than the microphone must not queue it without end.
    const samples = all.subarray(0, MAX_BACKLOG - this.backlog);
    if (!samples.length) return;
    this.backlog += samples.length;
    this.chain = this.chain
      .then(() => this.process(samples, at))
      .finally(() => {
        this.backlog -= samples.length;
      })
      .catch(() => {
        if (this.closed) return;
        this.close();
        this.events.failed();
      });
  }

  private async process(samples: Float32Array, at: number): Promise<void> {
    for (let offset = 0; offset < samples.length && !this.closed; ) {
      const part = samples.subarray(offset, offset + VAD_WINDOW - this.filled);
      this.window.set(part, VAD_CONTEXT + this.filled);
      this.filled += part.length;
      offset += part.length;
      if (this.filled < VAD_WINDOW) return;
      this.filled = 0;
      const input = this.window.slice();
      this.window.copyWithin(0, VAD_WINDOW);
      const answer = await this.unlessBusy(this.models.vad(input, this.state));
      if (!answer) continue;
      const { probability, state } = answer;
      this.state = state;
      if (probability >= SPEECH) this.lastSpeechAt = at;
      await this.hear(input.subarray(VAD_CONTEXT), probability >= SPEECH);
    }
  }

  private async hear(samples: Float32Array, speech: boolean): Promise<void> {
    if (this.closed) return;
    this.audio.push(samples);
    this.length += samples.length;
    const limit = this.speaking ? TURN_SAMPLES : PRE_ROLL;
    while (this.length - (this.audio[0]?.length ?? 0) >= limit)
      this.length -= this.audio.shift()?.length ?? 0;
    if (speech) {
      this.silenceMs = 0;
      this.asked = false;
      if (this.speaking) return;
      this.speaking = true;
      this.events.speechStarted();
      return;
    }
    if (!this.speaking) return;
    this.silenceMs += WINDOW_MS;
    if (this.silenceMs >= END_AFTER_MS) return this.end(null);
    if (this.asked || this.silenceMs < ASK_AFTER_MS) return;
    this.asked = true;
    const turn = new Float32Array(this.length);
    let at = 0;
    for (const chunk of this.audio) {
      turn.set(chunk, at);
      at += chunk.length;
    }
    const started = performance.now();
    const probability = await this.unlessBusy(this.models.turn(turn));
    // Asked again at the next window; the long silence ends the turn whatever happens.
    if (probability === null) this.asked = false;
    else if (!this.closed && probability > COMPLETE)
      this.end(Math.round(performance.now() - started));
  }

  /** Null for a call the worker had no room for; other failures are thrown. */
  private async unlessBusy<T>(call: Promise<T>): Promise<T | null> {
    try {
      return await call;
    } catch (error) {
      if (error instanceof VoiceBusyError) return null;
      throw error;
    }
  }

  private end(askMs: number | null): void {
    this.speaking = false;
    this.silenceMs = 0;
    this.asked = false;
    this.audio = [];
    this.length = 0;
    this.events.turnEnded(this.lastSpeechAt, askMs);
  }
}
