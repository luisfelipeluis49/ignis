// ElevenLabs Scribe real-time adapter (AGENTS.md 10.2). Checked against elevenlabs.io/docs on
// 2026-11-25: /v1/speech-to-text/realtime, "xi-api-key", the query parameters below,
// input_audio_chunk up, partial_transcript and committed_transcript_with_timestamps down.
//
// No language_code is sent, so none is forced. Mid-sentence switching is documented only for
// scribe_v3_live (multilang_mode, which other models refuse). The default stays
// scribe_v2_realtime, as AGENTS.md 10.2 names it; IGNIS_ELEVENLABS_MODEL chooses.
//
// Retention: enable_logging=false is zero retention, for Enterprise accounts only, so it is sent
// only when asked for. Without it ElevenLabs retains what it is sent (8.2, 8.4).
//
// partial_transcript carries no words. The docs do not say whether word times count from the
// start of the session; they are read that way, and are not used to drop anything.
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

export const ELEVENLABS_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
export const ELEVENLABS_MODELS = ["scribe_v2_realtime", "scribe_v3_live"] as const;
export type ElevenLabsModel = (typeof ELEVENLABS_MODELS)[number];
export const ELEVENLABS_COMMIT_STRATEGIES = ["manual", "vad", "turn_prediction"] as const;
export type ElevenLabsCommitStrategy = (typeof ELEVENLABS_COMMIT_STRATEGIES)[number];

// The docs disagree on the real-time limit (50 or 100 terms): the smaller one. 1000 characters.
const MAX_TERMS = 50;
const MAX_CHARS = 1000;

export interface ElevenLabsOptions extends SocketOptions {
  model?: ElevenLabsModel;
  commitStrategy?: ElevenLabsCommitStrategy;
  /** Enterprise accounts only. */
  zeroRetention?: boolean;
}

/** Trying again would be refused again. */
const REFUSALS = new Set(["auth_error", "quota_exceeded", "unaccepted_terms", "invalid_request"]);
const ERRORS = new Set([
  ...REFUSALS,
  "error",
  "transcriber_error",
  "input_error",
  "commit_throttled",
  "rate_limited",
  "queue_overflow",
  "resource_exhausted",
  "session_time_limit_exceeded",
  "chunk_size_exceeded",
  "insufficient_audio_activity",
]);

interface Word {
  text?: unknown;
  start?: unknown;
  end?: unknown;
  type?: unknown;
  logprob?: unknown;
}

function session(link: Link): Session {
  /** The sentence was ended here: a late commit for it, before any new audio, is not repeated. */
  let ended = false;
  return {
    frame(pcm16, commit) {
      if (!commit) ended = false;
      return JSON.stringify({
        message_type: "input_audio_chunk",
        audio_base_64: Buffer.from(pcm16).toString("base64"),
        commit,
        sample_rate: 16000,
      });
    },
    receive(message) {
      const type = String(message.message_type);
      if (ERRORS.has(type)) {
        // One of the fixed names above, never the vendor's description.
        link.error(type);
        if (REFUSALS.has(type)) link.fail("recogniser_refused");
        return;
      }
      const text = typeof message.text === "string" ? message.text : "";
      const language = toLanguage(message.language_code);
      if (type === "partial_transcript") link.partial({ words: [], text, language });
      // committed_transcript says the same without words or language: only this one is used.
      else if (type === "committed_transcript_with_timestamps" && !ended) {
        const heard = Array.isArray(message.words) ? (message.words as Word[]) : [];
        link.final({
          text,
          language,
          words: heard
            .filter((word) => word.type === "word")
            .map((word) => ({
              text: String(word.text ?? "").trim(),
              confidence: typeof word.logprob === "number" ? Math.exp(word.logprob) : 0,
              startMs: link.time(number(word.start) * 1000),
              endMs: link.time(number(word.end) * 1000),
            })),
        });
      }
    },
    flush: () => link.silence(100, true),
    reset: () => {
      ended = true;
    },
    // There is nothing to say: closing the socket ends the session.
    stop: () => {},
  };
}

export class ElevenLabsAsr extends SocketAsr {
  private readonly model: ElevenLabsModel;
  private readonly commitStrategy: ElevenLabsCommitStrategy;
  private readonly zeroRetention: boolean;

  constructor({
    model = "scribe_v2_realtime",
    commitStrategy = "manual",
    zeroRetention = false,
    ...options
  }: ElevenLabsOptions) {
    super(settings(options, ELEVENLABS_URL));
    this.model = model;
    this.commitStrategy = commitStrategy;
    this.zeroRetention = zeroRetention;
  }

  protected dialect(_languages: string[], keyterms: string[]): Dialect {
    const url = new URL(this.settings.url);
    const query = url.searchParams;
    query.set("model_id", this.model);
    query.set("audio_format", "pcm_16000");
    query.set("include_timestamps", "true");
    query.set("include_language_detection", "true");
    // Defaults to "manual" (flush commits); env can opt into "vad" or "turn_prediction".
    query.set("commit_strategy", this.commitStrategy);
    if (this.model === "scribe_v3_live") query.set("multilang_mode", "true");
    if (this.zeroRetention) query.set("enable_logging", "false");
    let chars = 0;
    for (const term of keyterms.slice(0, MAX_TERMS)) {
      chars += term.length;
      if (chars > MAX_CHARS) break;
      query.append("keyterms", term);
    }
    const headers = { "xi-api-key": this.settings.apiKey };
    return { timed: false, endpoint: () => ({ url: url.href, headers }), session };
  }
}
