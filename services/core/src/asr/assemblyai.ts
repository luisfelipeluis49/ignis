// AssemblyAI streaming adapter (AGENTS.md 10.2). Checked against assemblyai.com/docs on
// 2026-11-25: /v3/ws, the key in "Authorization" without a scheme, the query parameters below,
// binary PCM in chunks of 20 to 1000 ms, Begin, Turn and Error messages, ForceEndpoint and
// Terminate.
//
// Streaming code-switches by default; language_codes only biases towards the pair, so no language
// is forced. AGENTS.md 10.2 names "Universal (streaming)", so the default model is
// universal-3-6-pro; IGNIS_ASSEMBLYAI_MODEL chooses another.
//
// A turn is final on end_of_turn alone. The current docs say turn_is_formatted always matches it
// and do not mention format_turns, so that parameter is not sent. Should an account or model send
// an unformatted end_of_turn first and a formatted copy after, the first one is taken: waiting
// for the second could leave a sentence without a final.
//
// Retention: there is no request flag. Streaming has zero retention only for an account that has
// opted out of model training, a dashboard setting on paid plans (8.2, 8.4).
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
import type { AsrWord } from "./types.ts";

export const ASSEMBLYAI_URL = "wss://streaming.assemblyai.com/v3/ws";
export const ASSEMBLYAI_MODELS = [
  "universal-3-6-pro",
  "assemblyai-stt-3-7-realtime",
  "assemblyai-stt-3-7-realtime-agent",
] as const;
export type AssemblyAiModel = (typeof ASSEMBLYAI_MODELS)[number];

const MAX_TERMS = 100;
const MAX_TERM_CHARS = 50;

export interface AssemblyAiOptions extends SocketOptions {
  model?: AssemblyAiModel;
}

interface Word {
  text?: unknown;
  start?: unknown;
  end?: unknown;
  confidence?: unknown;
  speaker?: unknown;
}

/** Speakers are "A", "B"…; anything else (UNKNOWN, PENDING) is nobody. */
const speakerIndex = (label: unknown) =>
  typeof label === "string" && /^[A-Z]$/.test(label) ? label.charCodeAt(0) - 65 : undefined;

function session(link: Link, model: string): Session {
  /** The last turn that ended: nothing more is taken for it. */
  let ended = -1;
  return {
    frame: (pcm16) => pcm16,
    receive(message) {
      if (message.type === "Error") {
        link.error("recogniser_error", number(message.error_code));
        return;
      }
      if (message.type === "Begin") {
        // Unknown parameters are ignored silently: this echo shows which model answers.
        const applied = (message.configuration as { model?: unknown } | undefined)?.model;
        if (applied !== undefined && applied !== model) link.error("model_mismatch");
        return;
      }
      if (message.type !== "Turn") return;
      const order = number(message.turn_order);
      if (order <= ended) return;
      const raw = Array.isArray(message.words) ? (message.words as Word[]) : [];
      const words: AsrWord[] = raw.map((word) => {
        const speaker = speakerIndex(word.speaker);
        return {
          text: String(word.text ?? ""),
          confidence: number(word.confidence),
          startMs: link.time(number(word.start)),
          endMs: link.time(number(word.end)),
          ...(speaker === undefined ? {} : { speaker }),
        };
      });
      const language = toLanguage(message.language_code);
      // `transcript` holds only finalised words: a partial is made of all of them.
      if (message.end_of_turn !== true) link.partial({ words, language });
      else if (typeof message.transcript === "string" && message.transcript) {
        ended = order;
        link.final({ words, text: message.transcript, language });
      }
    },
    flush: () => link.send('{"type":"ForceEndpoint"}'),
    stop: () => link.send('{"type":"Terminate"}'),
  };
}

export class AssemblyAiAsr extends SocketAsr {
  private readonly model: AssemblyAiModel;

  constructor({ model = "universal-3-6-pro", ...options }: AssemblyAiOptions) {
    super(settings(options, ASSEMBLYAI_URL));
    this.model = model;
  }

  protected dialect(languages: string[], keyterms: string[]): Dialect {
    const url = new URL(this.settings.url);
    const query = url.searchParams;
    query.set("speech_model", this.model);
    query.set("encoding", "pcm_s16le");
    query.set("sample_rate", "16000");
    query.set("language_codes", JSON.stringify(languages));
    query.set("language_detection", "true");
    // Longer terms are ignored by the vendor, and more than the maximum is refused.
    const terms = keyterms.filter((term) => term.length <= MAX_TERM_CHARS).slice(0, MAX_TERMS);
    if (terms.length) query.set("keyterms_prompt", JSON.stringify(terms));
    if (this.settings.diarize) query.set("speaker_labels", "true");
    const headers = { authorization: this.settings.apiKey };
    return {
      // Chunks under 20 ms are refused; 50 ms is what is recommended.
      minChunkMs: 50,
      timed: true,
      endpoint: () => ({ url: url.href, headers }),
      session: (link) => session(link, this.model),
    };
  }
}
