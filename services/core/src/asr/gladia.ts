// Gladia live adapter (AGENTS.md 10.2). Checked against docs.gladia.io on 2026-11-25: POST
// /v2/live with "x-gladia-key" returns an id and a WebSocket URL that carries its own token;
// binary PCM up; "transcript" messages down; stop_recording; DELETE /v2/live/{id}.
//
// language_config lists the pair with code_switching on. Gladia documents that language is
// detected per utterance, not within one.
//
// Retention: there is no flag. Paid plans keep audio and transcripts for weeks and zero
// retention is an Enterprise account setting, so each session is deleted once it is over. That is
// best effort, not zero retention (8.2, 8.4).
//
// Gladia documents no message that finishes an utterance: when the audio stops, silence longer
// than the endpointing is sent instead.
import { AsrError } from "./deepgram.ts";
import {
  type Dialect,
  type Link,
  number,
  type Session,
  SocketAsr,
  type SocketOptions,
  settings,
  toLanguage,
} from "./socket.ts";

export const GLADIA_URL = "https://api.gladia.io/v2/live";
export const GLADIA_MODEL = "solaria-1";
const ENDPOINTING_S = 0.3;
const SILENCE_MS = 600;

export interface GladiaOptions extends SocketOptions {
  /** Waits before each attempt to delete a finished session, which is not at once deletable. */
  deleteDelaysMs?: number[];
}

interface Utterance {
  text?: unknown;
  language?: unknown;
  words?: {
    word?: unknown;
    start?: unknown;
    end?: unknown;
    confidence?: unknown;
    language?: unknown;
  }[];
}

function session(link: Link): Session {
  return {
    frame: (pcm16) => pcm16,
    receive(message) {
      const error = message.error as { status_code?: unknown } | null | undefined;
      if (error || message.type === "error") {
        const status = Number(error?.status_code);
        link.error("recogniser_error", Number.isFinite(status) ? status : undefined);
        return;
      }
      if (message.type !== "transcript") return;
      const data = message.data as { is_final?: unknown; utterance?: Utterance };
      const utterance = data.utterance;
      if (!utterance) return;
      const words = (utterance.words ?? []).map((raw) => {
        const language = toLanguage(raw.language);
        return {
          text: String(raw.word ?? "").trim(),
          confidence: number(raw.confidence),
          startMs: link.time(number(raw.start) * 1000),
          endMs: link.time(number(raw.end) * 1000),
          ...(language ? { language } : {}),
        };
      });
      const heard = {
        words: words.filter((word) => word.text),
        text: typeof utterance.text === "string" ? utterance.text : undefined,
        language: toLanguage(utterance.language),
      };
      if (data.is_final === true) link.final(heard);
      else link.partial(heard);
    },
    flush: () => link.silence(SILENCE_MS),
    stop: () => link.send('{"type":"stop_recording"}'),
  };
}

export class GladiaAsr extends SocketAsr {
  private readonly deleteDelaysMs: number[];

  constructor({ deleteDelaysMs = [1000, 5000, 30_000, 120_000], ...options }: GladiaOptions) {
    super(settings(options, GLADIA_URL));
    this.deleteDelaysMs = deleteDelaysMs;
  }

  protected dialect(languages: string[], keyterms: string[]): Dialect {
    const body = JSON.stringify({
      model: GLADIA_MODEL,
      encoding: "wav/pcm",
      bit_depth: 16,
      sample_rate: 16000,
      channels: 1,
      endpointing: ENDPOINTING_S,
      // The default, 5 s, would cut sentences in two.
      maximum_duration_without_endpointing: 60,
      language_config: { languages, code_switching: true },
      ...(keyterms.length
        ? {
            realtime_processing: {
              custom_vocabulary: true,
              custom_vocabulary_config: { vocabulary: keyterms },
            },
          }
        : {}),
      messages_config: {
        receive_partial_transcripts: true,
        receive_final_transcripts: true,
        receive_speech_events: false,
        receive_pre_processing_events: false,
        receive_post_processing_events: false,
        receive_acknowledgments: false,
        receive_lifecycle_events: false,
        receive_errors: true,
      },
    });
    return { timed: true, endpoint: () => this.initiate(body), session };
  }

  private async initiate(body: string) {
    const { url, apiKey, connectTimeoutMs, log } = this.settings;
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gladia-key": apiKey },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(connectTimeoutMs),
    });
    if (!response.ok) {
      log("asr_error", { code: "session_refused", status: response.status });
      throw new AsrError("connect_failed");
    }
    const created = (await response.json()) as { id?: unknown; url?: unknown };
    const { id } = created;
    if (typeof id !== "string") throw new AsrError("connect_failed");
    const dispose = () => void this.erase(id);
    // The audio goes only over TLS, unless a test serves the whole exchange without it.
    const scheme = url.startsWith("https:") ? "wss://" : "ws://";
    if (typeof created.url !== "string" || !created.url.startsWith(scheme)) {
      dispose();
      throw new AsrError("connect_failed");
    }
    return { url: created.url, headers: {}, dispose };
  }

  private async erase(id: string): Promise<void> {
    const { url, apiKey, connectTimeoutMs, log } = this.settings;
    let status: number | undefined;
    for (const delay of this.deleteDelaysMs) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const response = await fetch(`${url}/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: { "x-gladia-key": apiKey },
          redirect: "error",
          signal: AbortSignal.timeout(connectTimeoutMs),
        });
        status = response.status;
        // 202 deleted, 404 already gone.
        if (status === 202 || status === 404) return;
      } catch {
        status = undefined;
      }
    }
    log("asr_error", { code: "delete_failed", ...(status === undefined ? {} : { status }) });
  }
}
