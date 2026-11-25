// Soniox real-time adapter (AGENTS.md 10.2). Checked against soniox.com/docs on 2026-11-25: the
// WebSocket API, "Authorization: Bearer <key>", the JSON start request, binary PCM, tokens with
// is_final and language, the <end> and <fin> tokens, finalize and keepalive messages, and the
// empty text frame that ends a stream.
//
// language_hints only biases; language_hints_strict is never sent, so no language is forced.
// Soniox documents that real-time audio and transcripts are not stored: there is no flag to set.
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

export const SONIOX_URL = "wss://stt-rt.soniox.com/transcribe-websocket";
export const SONIOX_MODEL = "stt-rt-v6";

interface Token {
  text?: unknown;
  start_ms?: unknown;
  end_ms?: unknown;
  confidence?: unknown;
  is_final?: unknown;
  speaker?: unknown;
  language?: unknown;
}

/** Tokens are words or parts of words; a space starts a new word. */
function words(tokens: Token[], time: Link["time"]): AsrWord[] {
  const out: AsrWord[] = [];
  let boundary = true;
  for (const token of tokens) {
    const raw = String(token.text ?? "");
    if (/^\s/.test(raw)) boundary = true;
    const text = raw.trim();
    if (text) {
      const word = out.at(-1);
      if (word && !boundary) {
        word.text += text;
        word.endMs = time(number(token.end_ms));
        word.confidence = Math.min(word.confidence, number(token.confidence));
      } else {
        const language = toLanguage(token.language);
        const speaker = Number(token.speaker);
        out.push({
          text,
          confidence: number(token.confidence),
          startMs: time(number(token.start_ms)),
          endMs: time(number(token.end_ms)),
          ...(language ? { language } : {}),
          // Soniox numbers speakers from "1".
          ...(speaker >= 1 ? { speaker: speaker - 1 } : {}),
        });
      }
      boundary = false;
    }
    if (/\s$/.test(raw)) boundary = true;
  }
  return out;
}

function session(link: Link, start: object): Session {
  /** Final tokens of the sentence in progress. Non-final ones come again with every response. */
  let final: Token[] = [];
  return {
    open: () => link.send(JSON.stringify(start)),
    frame: (pcm16) => pcm16,
    receive(message) {
      if (message.error_code !== undefined) {
        const status = number(message.error_code);
        link.error("recogniser_error", status);
        // A bad request, key or account: the same again would be refused too.
        if (status === 400 || status === 401 || status === 402) link.fail("recogniser_refused");
        return;
      }
      const tokens = Array.isArray(message.tokens) ? (message.tokens as Token[]) : [];
      const interim: Token[] = [];
      let open = false;
      for (const token of tokens) {
        if (token.text === "<end>" || token.text === "<fin>") {
          link.final({ words: words(final, link.time) });
          final = [];
          open = false;
          continue;
        }
        (token.is_final === true ? final : interim).push(token);
        open = true;
      }
      if (open) link.partial({ words: words([...final, ...interim], link.time) });
    },
    flush() {
      // The docs ask for about 200 ms of silence before finalize.
      link.silence(200);
      link.send('{"type":"finalize"}');
    },
    reset: () => {
      final = [];
    },
    keepAlive: () => link.send('{"type":"keepalive"}'),
    stop: () => link.send(""),
  };
}

export class SonioxAsr extends SocketAsr {
  constructor(options: SocketOptions) {
    super(settings(options, SONIOX_URL));
  }

  protected dialect(languages: string[], keyterms: string[]): Dialect {
    const { url, apiKey, diarize } = this.settings;
    const start = {
      model: SONIOX_MODEL,
      audio_format: "pcm_s16le",
      sample_rate: 16000,
      num_channels: 1,
      language_hints: languages,
      enable_language_identification: true,
      enable_endpoint_detection: true,
      ...(diarize ? { enable_speaker_diarization: true } : {}),
      ...(keyterms.length ? { context: { terms: keyterms } } : {}),
    };
    return {
      timed: true,
      endpoint: () => ({ url, headers: { authorization: `Bearer ${apiKey}` } }),
      session: (link) => session(link, start),
    };
  }
}
