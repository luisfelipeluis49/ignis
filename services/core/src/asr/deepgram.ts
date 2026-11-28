// Deepgram streaming adapter (AGENTS.md 10.2). Checked against developers.deepgram.com on
// 2026-11-25: /v1/listen, "Authorization: Token <key>", the query parameters below, Results and
// UtteranceEnd messages, and KeepAlive, Finalize and CloseStream as text frames.
//
// Nothing here logs anything but fixed codes: not the URL (it holds the keyterms), not what
// Deepgram says about an error, never text or audio. Audio waiting for a connection is held in
// memory only, bounded, and cleared on close.
//
// mip_opt_out=true opts out of model training and gives zero retention for audio and
// transcripts per Deepgram's docs (2026-11-28); redact_usage=true replaces keyterms (company
// terms and colleagues' names) with [REDACTED] in 90-day usage records. Self-serve Terms of
// Service do not contractually bind zero retention and include no DPA (8.4; contractual
// actions and legal review deferred until real investors or customers).
import type { Language } from "@ignis/contracts";
import type { Log } from "../log.ts";
import { ResultQueue } from "./queue.ts";
import type { AsrAdapter, AsrResult, AsrStream, AsrWord } from "./types.ts";

export const DEEPGRAM_URL = "wss://api.deepgram.com/v1/listen";

export interface DeepgramOptions {
  apiKey: string;
  log: Log;
  /** Tell speakers apart. Only for system audio: a microphone is its owner (8.5). */
  diarize?: boolean;
  /** Tests point this at a local server. */
  url?: string;
  /** Deepgram closes a socket that is sent nothing for 10 s; it asks for one every 3 to 5 s. */
  keepAliveMs?: number;
  connectTimeoutMs?: number;
  /**
   * A client sends only speech, so Deepgram may never hear the silence that ends a sentence:
   * after this long without audio it is asked to finalise.
   */
  finalizeIdleMs?: number;
  /** How long to wait for that final before what was heard is used; twice finalizeIdleMs. */
  abandonMs?: number;
  /** Waits before each reconnection attempt; the stream fails after the last. */
  retryDelaysMs?: number[];
  /** Audio kept while there is no connection; older audio is dropped. */
  maxBufferedMs?: number;
}

type Settings = Required<DeepgramOptions>;

const BYTES_PER_MS = 32;
/** A connection that lived this long was a good one, even without results. */
const STABLE_MS = 10_000;
const ABBREVIATIONS = new Set(["mr.", "mrs.", "ms.", "dr.", "st.", "vs.", "etc.", "e.g.", "i.e."]);

function endsSentence(word: string | undefined): boolean {
  if (!word || !/[.?!]$/.test(word)) return false;
  return !ABBREVIATIONS.has(word.toLowerCase());
}

export class AsrError extends Error {
  override name = "AsrError";
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** "multi" is Deepgram's code-switching mode; a language is never forced (10.2). */
function listenUrl(settings: Settings, keyterms: string[]): string {
  const url = new URL(settings.url);
  const query = url.searchParams;
  query.set("model", "nova-3");
  query.set("language", "multi");
  query.set("encoding", "linear16");
  query.set("sample_rate", "16000");
  query.set("channels", "1");
  query.set("interim_results", "true");
  query.set("punctuate", "true");
  query.set("endpointing", "100");
  query.set("utterance_end_ms", "1000");
  query.set("mip_opt_out", "true");
  query.set("redact_usage", "true");
  for (const term of keyterms) query.append("keyterm", term);
  // Not diarize_model: streaming refuses it (changelog of 2026-05-13), whatever other pages say.
  if (settings.diarize) query.set("diarize", "true");
  return url.href;
}

/** Deepgram answers "pt" or "es"; the contract names pt-BR and es-419. */
function language(tag: unknown): Language | null {
  if (typeof tag !== "string") return null;
  const base = tag.split("-")[0]?.toLowerCase();
  if (base === "en") return "en";
  if (base === "pt") return "pt-BR";
  if (base === "es") return "es-419";
  return null;
}

function dominant(words: AsrWord[]): Language {
  const counts = new Map<Language, number>();
  for (const { language } of words)
    if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "en";
}

interface RawWord {
  word?: unknown;
  punctuated_word?: unknown;
  start?: unknown;
  end?: unknown;
  confidence?: unknown;
  language?: unknown;
  speaker?: unknown;
}

interface RawMessage {
  type?: unknown;
  is_final?: unknown;
  speech_final?: unknown;
  from_finalize?: unknown;
  last_word_end?: unknown;
  channel?: { alternatives?: { languages?: unknown[]; words?: RawWord[] }[] };
}

const number = (value: unknown) => (typeof value === "number" ? value : 0);

function words(message: RawMessage, offsetMs: number): AsrWord[] {
  const alternative = message.channel?.alternatives?.[0];
  // A word without a known language takes the first known one of its result.
  const fallback = alternative?.languages?.map(language).find(Boolean) ?? "en";
  return (alternative?.words ?? []).map((raw) => ({
    text: String(raw.punctuated_word ?? raw.word ?? ""),
    language: language(raw.language) ?? fallback,
    confidence: number(raw.confidence),
    startMs: offsetMs + number(raw.start) * 1000,
    endMs: offsetMs + number(raw.end) * 1000,
    ...(typeof raw.speaker === "number" ? { speaker: raw.speaker } : {}),
  }));
}

class DeepgramStream implements AsrStream {
  private readonly queue = new ResultQueue();
  private readonly settings: Settings;
  private readonly url: string;
  private socket: WebSocket | null = null;
  /** Finalised words of the sentence in progress. */
  private sentence: AsrWord[] = [];
  /** Words after those, shown in a partial and not yet final. */
  private interim: AsrWord[] = [];
  /** Audio waiting for a connection. */
  private waiting: Uint8Array[] = [];
  private waitingBytes = 0;
  private receivedBytes = 0;
  /** Where this connection's clock starts in the stream's audio. */
  private offsetMs = 0;
  private connecting = false;
  private closed = false;
  private attempts = 0;
  private keepAlive: ReturnType<typeof setInterval> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private lastAudioAt = Number.NEGATIVE_INFINITY;
  private lastSentAt = 0;
  private openedAt = 0;
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(settings: Settings, url: string) {
    this.settings = settings;
    this.url = url;
  }

  /** Resolves once the socket is open. */
  connect(): Promise<void> {
    this.connecting = true;
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url, {
        headers: { authorization: `Token ${this.settings.apiKey}` },
      });
      this.socket = socket;
      let opened = false;
      let ended = false;
      const end = () => {
        if (ended) return;
        ended = true;
        clearTimeout(timeout);
        if (!opened) reject(new AsrError("connect_failed"));
        if (this.socket !== socket) return;
        this.socket = null;
        this.connecting = false;
        clearInterval(this.keepAlive);
        if (opened && !this.closed) this.lost();
      };
      const timeout = setTimeout(() => {
        socket.close();
        end();
      }, this.settings.connectTimeoutMs);
      socket.addEventListener("open", () => {
        if (ended) return;
        clearTimeout(timeout);
        opened = true;
        this.connecting = false;
        if (this.closed) socket.close();
        else this.ready(socket);
        resolve();
      });
      socket.addEventListener("message", ({ data }) => {
        if (this.socket === socket && !this.closed && typeof data === "string") this.receive(data);
      });
      socket.addEventListener("error", end);
      socket.addEventListener("close", end);
    });
  }

  private ready(socket: WebSocket): void {
    this.offsetMs = (this.receivedBytes - this.waitingBytes) / BYTES_PER_MS;
    for (const chunk of this.waiting) socket.send(chunk);
    this.clearWaiting();
    this.lastSentAt = Date.now();
    this.openedAt = this.lastSentAt;
    this.keepAlive = setInterval(() => {
      if (Date.now() - this.lastSentAt < this.settings.keepAliveMs) return;
      if (socket.readyState !== WebSocket.OPEN) return;
      socket.send('{"type":"KeepAlive"}');
      this.lastSentAt = Date.now();
    }, this.settings.keepAliveMs / 4);
  }

  private clearWaiting(): void {
    this.waiting = [];
    this.waitingBytes = 0;
  }

  async send(pcm16: Uint8Array): Promise<void> {
    if (this.closed || !pcm16.byteLength) return;
    this.receivedBytes += pcm16.byteLength;
    this.lastAudioAt = Date.now();
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.audioStopped(), this.settings.finalizeIdleMs);
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.lastSentAt = this.lastAudioAt;
      this.socket.send(new Uint8Array(pcm16));
      return;
    }
    this.waiting.push(new Uint8Array(pcm16));
    this.waitingBytes += pcm16.byteLength;
    const limit = this.settings.maxBufferedMs * BYTES_PER_MS;
    while (this.waitingBytes > limit) this.waitingBytes -= this.waiting.shift()?.byteLength ?? 0;
    // A connection dropped while nobody spoke is opened again here.
    if (!this.connecting && !this.retry) this.reconnect();
  }

  /**
   * Asks for what is buffered. Deepgram does not promise an answer marked from_finalize, so the
   * sentence is closed here if none comes.
   */
  private audioStopped(): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send('{"type":"Finalize"}');
    this.idle = setTimeout(() => this.abandon(), this.settings.abandonMs);
  }

  /** The connection dropped. The sentence in progress ends with what was final. */
  private lost(): void {
    this.settings.log("asr_disconnected", { code: "connection_lost" });
    if (Date.now() - this.openedAt >= STABLE_MS) this.attempts = 0;
    this.abandon();
    // With nobody speaking there is nothing to reconnect for; `send` does it.
    if (Date.now() - this.lastAudioAt < this.settings.keepAliveMs) this.reconnect();
  }

  private reconnect(): void {
    const delay = this.settings.retryDelaysMs[this.attempts];
    if (delay === undefined) {
      this.settings.log("asr_gave_up", { code: "reconnect_failed" });
      this.shut(new AsrError("reconnect_failed"));
      return;
    }
    this.attempts++;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      this.connect().catch(() => {
        if (!this.closed) this.reconnect();
      });
    }, delay);
  }

  private receive(data: string): void {
    try {
      const message = JSON.parse(data) as RawMessage;
      if (message.type === "Results") this.result(message);
      // -1 means the sentence was already finalised.
      else if (message.type === "UtteranceEnd" && message.last_word_end !== -1) this.finish();
      else if (message.type === "Error")
        this.settings.log("asr_error", { code: "recogniser_error" });
    } catch {
      // The error would quote what was said.
      this.settings.log("asr_error", { code: "bad_message" });
    }
  }

  private result(message: RawMessage): void {
    // A connection that delivers results is a good one.
    this.attempts = 0;
    const heard = words(message, this.offsetMs);
    if (message.is_final !== true) {
      this.interim = heard;
      this.emit("partial", [...this.sentence, ...heard]);
      return;
    }
    this.interim = [];
    this.sentence.push(...heard);
    if (
      message.speech_final === true ||
      message.from_finalize === true ||
      endsSentence(heard.at(-1)?.text)
    )
      this.finish();
    else if (heard.length) this.emit("partial", this.sentence);
  }

  private finish(abandoned = false): void {
    this.emit("final", this.sentence, abandoned);
    this.sentence = [];
  }

  /** No final words are coming: what was shown as a partial ends the sentence as it is. */
  private abandon(): void {
    this.sentence.push(...this.interim);
    this.interim = [];
    this.finish(true);
  }

  private emit(kind: AsrResult["kind"], heard: AsrWord[], abandoned = false): void {
    if (!heard.length) return;
    this.queue.push({
      kind,
      text: heard.map((word) => word.text).join(" "),
      language: dominant(heard),
      words: [...heard],
      ...(abandoned ? { abandoned } : {}),
    });
  }

  results(): AsyncIterable<AsrResult> {
    return this.queue.read();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send('{"type":"CloseStream"}');
    this.shut();
  }

  private shut(failure?: Error): void {
    this.closed = true;
    clearTimeout(this.retry);
    clearTimeout(this.idle);
    clearInterval(this.keepAlive);
    this.clearWaiting();
    this.sentence = [];
    this.interim = [];
    this.socket?.close(1000);
    this.queue.end(failure);
  }
}

export class DeepgramAsr implements AsrAdapter {
  private readonly settings: Settings;

  constructor(options: DeepgramOptions) {
    this.settings = {
      diarize: false,
      url: DEEPGRAM_URL,
      keepAliveMs: 3000,
      connectTimeoutMs: 5000,
      finalizeIdleMs: 500,
      abandonMs: (options.finalizeIdleMs ?? 500) * 2,
      retryDelaysMs: [100, 500, 1000, 2000, 4000],
      maxBufferedMs: 5000,
      ...options,
    };
  }

  // The language pair is not sent: "multi" covers it and keeps the switch.
  async open(_languagePair: string, keyterms: string[]): Promise<AsrStream> {
    try {
      return await this.connect(this.settings, keyterms);
    } catch (error) {
      // Diarisation together with language=multi is not confirmed by the docs: without it the
      // other side is one speaker, which beats no transcript.
      if (!this.settings.diarize) throw error;
      const stream = await this.connect({ ...this.settings, diarize: false }, keyterms);
      this.settings.log("asr_diarize_off", { code: "connect_failed" });
      return stream;
    }
  }

  private async connect(settings: Settings, keyterms: string[]): Promise<DeepgramStream> {
    const stream = new DeepgramStream(settings, listenUrl(settings, keyterms));
    await stream.connect();
    return stream;
  }
}
