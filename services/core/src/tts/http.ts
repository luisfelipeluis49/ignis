// The two vendors are one streaming HTTP request each, answered with raw PCM.
import type { Language } from "@ignis/contracts";
import type { Log } from "../log.ts";
import { speakPcm } from "./stream.ts";
import { TtsError, type TtsPort, type VoiceId } from "./types.ts";

export interface HttpTtsOptions {
  apiKey: string;
  log?: Log;
  /** Tests point this at a local server. */
  url?: string;
  /** The longest wait for the answer, or for its next part. */
  idleMs?: number;
}

export interface TtsRequest {
  url: string;
  headers: Record<string, string>;
  body: object;
}

export abstract class HttpTts implements TtsPort {
  protected abstract readonly engine: string;
  protected readonly options: HttpTtsOptions;

  constructor(options: HttpTtsOptions) {
    this.options = options;
  }

  protected abstract request(text: string, language: Language, voice: VoiceId): TtsRequest;

  speak(text: string, language: Language, voice: VoiceId, signal: AbortSignal) {
    return speakPcm(
      this.engine,
      text,
      signal,
      () => this.pcm(this.request(text, language, voice), signal),
      this.options.log,
    );
  }

  private async *pcm({ url, headers, body }: TtsRequest, signal: AbortSignal) {
    const stalled = new AbortController();
    const idleMs = this.options.idleMs ?? 5000;
    // Counts only while the vendor is awaited, not while the listener takes its time.
    const awaited = async <T>(promise: Promise<T>): Promise<T> => {
      const timer = setTimeout(() => stalled.abort(), idleMs);
      try {
        return await promise;
      } finally {
        clearTimeout(timer);
      }
    };
    const response = await awaited(
      fetch(url, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        // The key and the text go to the named host only.
        redirect: "error",
        signal: AbortSignal.any([signal, stalled.signal]),
      }),
    );
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || !response.body || /json|text\//.test(type)) {
      await response.body?.cancel();
      throw response.ok ? new TtsError("bad_audio") : new TtsError("refused", response.status);
    }
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await awaited(reader.read());
        if (done) return;
        yield value;
      }
    } finally {
      // Also when the listener stops early: the vendor stops synthesising.
      reader.cancel().catch(() => {});
    }
  }
}
