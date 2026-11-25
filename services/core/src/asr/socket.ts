// What the WebSocket recognisers other than Deepgram share: connecting, audio held while there
// is no connection, reconnecting, the audio's clock, and ending a sentence when the audio stops.
// Each engine adds only its protocol (`Dialect`, `Session`).
//
// A client sends only speech, so a recogniser may never hear the silence that ends a sentence:
// after `finalizeIdleMs` without audio the engine is asked to finish (`Session.flush`), and if no
// final answers, the last partial ends the sentence.
//
// Nothing here logs anything but fixed codes and numeric statuses: not the URL (it can hold a
// token or the keyterms), not what a vendor says about an error, never text or audio.
import type { Language } from "@ignis/contracts";
import type { Log } from "../log.ts";
import { AsrError } from "./deepgram.ts";
import { ResultQueue } from "./queue.ts";
import type { AsrAdapter, AsrResult, AsrStream, AsrWord } from "./types.ts";

const BYTES_PER_MS = 32;
/** A connection that lived this long was a good one, even without results. */
const STABLE_MS = 10_000;
/** Audio that stopped this recently is still being spoken: reconnect without waiting for more. */
const SPEAKING_MS = 3000;

export interface SocketOptions {
  apiKey: string;
  log: Log;
  /** Tell speakers apart, where the engine can. Only for system audio (8.5). */
  diarize?: boolean;
  /** Tests point this at a local server. */
  url?: string;
  connectTimeoutMs?: number;
  /** Quiet time after which the engine is asked to finish the sentence. */
  finalizeIdleMs?: number;
  /** How long to wait for that final before the last partial is used. */
  abandonMs?: number;
  /** How often a quiet connection is kept alive, for engines that need it. */
  keepAliveMs?: number;
  /** Waits before each reconnection attempt; the stream fails after the last. */
  retryDelaysMs?: number[];
  /** Audio kept while there is no connection; older audio is dropped. */
  maxBufferedMs?: number;
}

export type Settings = Required<SocketOptions>;

export function settings(options: SocketOptions, url: string): Settings {
  return {
    diarize: false,
    url,
    connectTimeoutMs: 5000,
    finalizeIdleMs: 500,
    abandonMs: 2000,
    keepAliveMs: 5000,
    retryDelaysMs: [100, 500, 1000, 2000, 4000],
    maxBufferedMs: 5000,
    ...options,
  };
}

/** A sentence, or the part of it heard so far. */
export interface Heard {
  words: AsrWord[];
  /** The engine's own text of the sentence; otherwise the words are joined. */
  text?: string | undefined;
  /** The engine's language for the whole sentence, when it names one. */
  language?: Language | undefined;
}

/** What a session may do with its connection. */
export interface Link {
  send(text: string): void;
  /** Sends silence, which is left out of the times reported for words. */
  silence(ms: number, commit?: boolean): void;
  /** A vendor offset on this connection, as an offset in the audio given to the stream. */
  time(vendorMs: number): number;
  partial(heard: Heard): void;
  final(heard: Heard): void;
  /** The vendor reported an error. `code` is one of ours, never the vendor's words. */
  error(code: string, status?: number): void;
  /** Trying again would not help: the stream fails. */
  fail(code: string): void;
}

/** One connection's protocol. */
export interface Session {
  /** Sent before any audio. */
  open?(): void;
  /** PCM as the frame this vendor takes. */
  frame(pcm16: Uint8Array<ArrayBuffer>, commit: boolean): string | Uint8Array<ArrayBuffer>;
  receive(message: Record<string, unknown>): void;
  /** The audio stopped: ask for the sentence to be finished. */
  flush(): void;
  /** The sentence in progress was ended without the vendor. */
  reset?(): void;
  keepAlive?(): void;
  /** Said before closing. */
  stop(): void;
}

export interface Endpoint {
  url: string;
  headers: Record<string, string>;
  /** Called once, when this connection is over. */
  dispose?(): void;
}

export interface Dialect {
  /** Shorter chunks are held until there is this much audio. */
  minChunkMs?: number;
  /** Word times are offsets on the connection, so late words can be told apart by them. */
  timed: boolean;
  endpoint(): Endpoint | Promise<Endpoint>;
  session(link: Link): Session;
}

export const number = (value: unknown) => (typeof value === "number" ? value : 0);

/** ISO 639-1 or 639-3 as the contract's languages; anything else is unknown. */
export function toLanguage(tag: unknown): Language | undefined {
  if (typeof tag !== "string") return undefined;
  const code = tag.split("-")[0]?.toLowerCase();
  if (code === "en" || code === "eng") return "en";
  if (code === "pt" || code === "por") return "pt-BR";
  if (code === "es" || code === "spa") return "es-419";
  return undefined;
}

/** "en__pt-BR" as the codes recognisers take: en, pt. */
export function pairCodes(languagePair: string): string[] {
  return languagePair.split("__").map((tag) => tag.split("-")[0] ?? tag);
}

function dominant(words: AsrWord[]): Language | undefined {
  const counts = new Map<Language, number>();
  for (const { language } of words)
    if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

class SocketStream implements AsrStream {
  private readonly queue = new ResultQueue();
  private readonly settings: Settings;
  private readonly dialect: Dialect;
  private socket: WebSocket | null = null;
  /** Set while the socket is open. */
  private session: Session | null = null;
  /** Audio waiting for a connection. */
  private waiting: Uint8Array<ArrayBuffer>[] = [];
  private waitingBytes = 0;
  /** Audio held until it makes a chunk of `minChunkMs`. */
  private held: Uint8Array[] = [];
  private heldBytes = 0;
  private receivedBytes = 0;
  /** Where this connection's clock starts in the stream's audio. */
  private offsetMs = 0;
  /** Audio sent on this connection, and where in it silence of our own went. */
  private sentMs = 0;
  private silences: { atMs: number; ms: number }[] = [];
  /** The last partial of the sentence in progress. */
  private pending: AsrResult | null = null;
  /** Words that end by then were already given in an abandoned sentence. */
  private cutoffMs = 0;
  private lastLanguage: Language;
  private connecting = false;
  private closed = false;
  private attempts = 0;
  private lastAudioAt = Number.NEGATIVE_INFINITY;
  private lastSentAt = 0;
  private openedAt = 0;
  private keepAlive: ReturnType<typeof setInterval> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(options: Settings, dialect: Dialect, firstLanguage: Language) {
    this.settings = options;
    this.dialect = dialect;
    this.lastLanguage = firstLanguage;
  }

  /** Resolves once the socket is open. */
  async connect(): Promise<void> {
    this.connecting = true;
    let endpoint: Endpoint;
    try {
      endpoint = await this.dialect.endpoint();
    } catch {
      this.connecting = false;
      // The error could quote a URL or a header.
      throw new AsrError("connect_failed");
    }
    if (this.closed) {
      endpoint.dispose?.();
      return;
    }
    await this.openSocket(endpoint);
  }

  private openSocket({ url, headers, dispose }: Endpoint): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, { headers });
      this.socket = socket;
      let opened = false;
      let ended = false;
      const end = () => {
        if (ended) return;
        ended = true;
        clearTimeout(timeout);
        dispose?.();
        if (!opened) reject(new AsrError("connect_failed"));
        if (this.socket !== socket) return;
        this.socket = null;
        this.session = null;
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
        if (this.closed) socket.close(1000);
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
    this.offsetMs = (this.receivedBytes - this.heldBytes - this.waitingBytes) / BYTES_PER_MS;
    this.sentMs = 0;
    this.silences = [];
    this.openedAt = Date.now();
    this.lastSentAt = this.openedAt;
    const session = this.dialect.session(this.link(socket));
    this.session = session;
    session.open?.();
    for (const chunk of this.waiting) this.transmit(chunk);
    this.clearWaiting();
    if (!session.keepAlive) return;
    this.keepAlive = setInterval(() => {
      if (Date.now() - this.lastSentAt < this.settings.keepAliveMs) return;
      if (socket.readyState === WebSocket.OPEN) session.keepAlive?.();
    }, this.settings.keepAliveMs / 4);
  }

  private link(socket: WebSocket): Link {
    const current = () => this.socket === socket && !this.closed;
    return {
      send: (text) => this.write(text),
      silence: (ms, commit = false) => {
        this.silences.push({ atMs: this.sentMs, ms });
        this.transmit(new Uint8Array(ms * BYTES_PER_MS), commit);
      },
      time: (vendorMs) => {
        let inserted = 0;
        for (const { atMs, ms } of this.silences)
          inserted += Math.max(0, Math.min(ms, vendorMs - atMs));
        return Math.round(this.offsetMs + vendorMs - inserted);
      },
      partial: (heard) => {
        if (!current()) return;
        // A connection that delivers results is a good one.
        this.attempts = 0;
        const result = this.result("partial", heard);
        if (!result) return;
        this.pending = result;
        this.queue.push(result);
      },
      final: (heard) => {
        if (!current()) return;
        this.attempts = 0;
        const result = this.result("final", heard);
        // An empty answer ends nothing: a partial still open is ended by the timer.
        if (!result) return;
        this.pending = null;
        this.lastLanguage = result.language;
        this.queue.push(result);
      },
      error: (code, status) =>
        this.settings.log("asr_error", { code, ...(status === undefined ? {} : { status }) }),
      fail: (code) => {
        if (!current()) return;
        this.settings.log("asr_gave_up", { code });
        this.shut(new AsrError(code));
      },
    };
  }

  private result(kind: AsrResult["kind"], heard: Heard): AsrResult | null {
    const words = this.dialect.timed
      ? heard.words.filter((word) => word.endMs > this.cutoffMs)
      : heard.words;
    // The engine's own text also covers any word just left out.
    const whole = words.length === heard.words.length;
    const own = whole ? heard.text?.trim() : undefined;
    const text = own ?? words.map((word) => word.text).join(" ");
    if (!text) return null;
    const language = dominant(words) ?? heard.language ?? this.lastLanguage;
    return { kind, text, language, words };
  }

  private receive(data: string): void {
    try {
      this.session?.receive(JSON.parse(data) as Record<string, unknown>);
    } catch {
      // The error would quote what was said.
      this.settings.log("asr_error", { code: "bad_message" });
    }
  }

  private write(frame: string | Uint8Array<ArrayBuffer>): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send(frame);
    this.lastSentAt = Date.now();
  }

  private transmit(pcm16: Uint8Array<ArrayBuffer>, commit = false): void {
    if (!this.session) return;
    this.write(this.session.frame(pcm16, commit));
    this.sentMs += pcm16.byteLength / BYTES_PER_MS;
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
    this.held.push(new Uint8Array(pcm16));
    this.heldBytes += pcm16.byteLength;
    if (this.heldBytes >= (this.dialect.minChunkMs ?? 0) * BYTES_PER_MS) this.release();
  }

  /** Hands the held audio to the connection, or keeps it until there is one. */
  private release(): void {
    if (!this.heldBytes) return;
    const chunk = new Uint8Array(this.heldBytes);
    let at = 0;
    for (const part of this.held) {
      chunk.set(part, at);
      at += part.byteLength;
    }
    this.dropHeld();
    if (this.session && this.socket?.readyState === WebSocket.OPEN) {
      this.transmit(chunk);
      return;
    }
    this.waiting.push(chunk);
    this.waitingBytes += chunk.byteLength;
    const limit = this.settings.maxBufferedMs * BYTES_PER_MS;
    while (this.waitingBytes > limit) this.waitingBytes -= this.waiting.shift()?.byteLength ?? 0;
    // A connection dropped while nobody spoke is opened again here.
    if (!this.connecting && !this.retry) this.reconnect();
  }

  private dropHeld(): void {
    this.held = [];
    this.heldBytes = 0;
  }

  private audioStopped(): void {
    const minimum = this.dialect.minChunkMs ?? 0;
    const short = this.heldBytes > 0 && this.heldBytes < minimum * BYTES_PER_MS;
    // What is held and under the minimum is made up with silence.
    if (short && this.session) {
      const missing = minimum * BYTES_PER_MS - this.heldBytes;
      this.silences.push({
        atMs: this.sentMs + this.heldBytes / BYTES_PER_MS,
        ms: missing / BYTES_PER_MS,
      });
      this.held.push(new Uint8Array(missing));
      this.heldBytes += missing;
    }
    this.release();
    if (!this.session || this.socket?.readyState !== WebSocket.OPEN) return;
    this.session.flush();
    this.idle = setTimeout(() => this.abandon(), this.settings.abandonMs);
  }

  /** The connection dropped. */
  private lost(): void {
    this.settings.log("asr_disconnected", { code: "connection_lost" });
    if (Date.now() - this.openedAt >= STABLE_MS) this.attempts = 0;
    this.abandon();
    // With nobody speaking there is nothing to reconnect for; `send` does it.
    if (Date.now() - this.lastAudioAt < SPEAKING_MS) this.reconnect();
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

  /** No final is coming: what was shown as a partial ends the sentence as it is. */
  private abandon(): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    this.cutoffMs = this.receivedBytes / BYTES_PER_MS;
    this.session?.reset?.();
    this.queue.push({ ...pending, kind: "final", abandoned: true });
  }

  results(): AsyncIterable<AsrResult> {
    return this.queue.read();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    if (this.socket?.readyState === WebSocket.OPEN) this.session?.stop();
    this.shut();
  }

  private shut(failure?: Error): void {
    this.closed = true;
    clearTimeout(this.retry);
    clearTimeout(this.idle);
    clearInterval(this.keepAlive);
    this.clearWaiting();
    this.dropHeld();
    this.pending = null;
    // A socket still connecting is closed when it opens, so that its end is still seen.
    if (this.socket?.readyState !== WebSocket.CONNECTING) this.socket?.close(1000);
    this.queue.end(failure);
  }
}

export abstract class SocketAsr implements AsrAdapter {
  protected readonly settings: Settings;

  constructor(options: Settings) {
    this.settings = options;
  }

  protected abstract dialect(languages: string[], keyterms: string[]): Dialect;

  async open(languagePair: string, keyterms: string[]): Promise<AsrStream> {
    const languages = pairCodes(languagePair);
    const dialect = this.dialect(languages, keyterms.map((term) => term.trim()).filter(Boolean));
    const stream = new SocketStream(this.settings, dialect, toLanguage(languages[0]) ?? "en");
    await stream.connect();
    return stream;
  }
}
