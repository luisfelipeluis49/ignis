// One audio source of a capture: its decoder, its recogniser stream and its sentences.
// Audio is accepted only while the capture lives; `close` discards everything not yet handed to
// the recogniser. Nothing is kept, logged or written.
import type { AudioSource, TranscriptLinePayload } from "@ignis/contracts";
import type { AsrAdapter, AsrResult, AsrStream } from "../asr/types.ts";
import { errorCode, type Log, type LogFields } from "../log.ts";
import { type Decoded, SourceDecoder } from "./audio.ts";
import type { Heard } from "./fastpath.ts";
import { newId } from "./ids.ts";

const DEFAULT_LANGUAGE_PAIR = "en__pt-BR";
const KEYTERMS = ["Ignis"];
const BYTES_PER_MS = 32;
/** Frames held while the decoder and recogniser open: 5 s. */
const MAX_QUEUED_FRAMES = 250;
export const REOPEN_AFTER_MS = 5000;
/** Of audio covered by a grouped mic, this much goes on as silence, so that a sentence ends. */
const COVERED_SILENCE_MS = 1000;
/** Then one silent frame this often, so that the recogniser keeps the stream open. */
const COVERED_KEEPALIVE_MS = 3000;
/** How far back an audio offset can be traced to its arrival: about a minute of frames. */
const MAX_ARRIVALS = 3000;
/** Of audio held for voice recognition: the longest sentence it can take whole. */
const KEPT_MS = 30_000;

export interface SourceContext {
  sessionId: string;
  userId: string;
  source: AudioSource;
  languagePair?: string;
  asr: AsrAdapter;
  log: Log;
  now: () => number;
  /** Resolves with the session's keyterms; never rejects. */
  keyterms?: Promise<string[]>;
  /**
   * Each decoded packet with the time the server received it. True: its audio is not to be
   * transcribed (a grouped mic covers it, 9.4).
   */
  audio?(pcm: Uint8Array[], receivedAt: number): boolean;
  /**
   * Hold the last seconds in memory, so that a finished sentence's voice can be recognised
   * (D-056). Only when IGNIS_VOICEPRINTS is on. Wiped with the stream; never written.
   */
  keep?: boolean;
  line(payload: TranscriptLinePayload): void;
  /** After `line`: the same sentence with its words, for the fast path. */
  heard(heard: Heard): void;
  /** The recogniser could not be reopened, or was lost. */
  unavailable(): void;
}

export class Source {
  private readonly context: SourceContext;
  private decoder: SourceDecoder | null = null;
  private stream: AsrStream | null = null;
  private opening = false;
  private closed = false;
  private queued: { sequence: number; packet: Uint8Array; at: number }[] = [];
  /** How long the audio has been covered, and since the last silent frame sent for it. */
  private coveredMs = 0;
  private unsentMs = 0;
  private segment: { id: string; partialLogged: boolean } | null = null;
  /** When speech was last heard, on the session clock. */
  private lastSpeechAt: number;
  private failedAt = Number.NEGATIVE_INFINITY;
  /** The recogniser was closed for silence. */
  private paused = false;
  /** Audio position in the current stream and when it arrived, for stage timings. */
  private sentMs = 0;
  private arrivals: { endMs: number; at: number }[] = [];
  private reportedBadPacket = false;
  private kept: { startMs: number; pcm: Uint8Array }[] = [];

  constructor(context: SourceContext) {
    this.context = context;
    this.lastSpeechAt = context.now();
  }

  /** Opens the decoder and the recogniser. Frames that arrive meanwhile wait for `flush`. */
  async open(): Promise<void> {
    this.opening = true;
    try {
      const pair = this.context.languagePair ?? DEFAULT_LANGUAGE_PAIR;
      const [decoder, stream] = await Promise.allSettled([
        this.decoder ?? SourceDecoder.create(),
        this.context.keyterms
          ? this.context.keyterms.then((keyterms) =>
              // Not opened for a capture that ended while its pack was compiled.
              this.closed ? null : this.context.asr.open(pair, [...keyterms]),
            )
          : this.context.asr.open(pair, [...KEYTERMS]),
      ]);
      if (decoder.status === "fulfilled") this.decoder = decoder.value;
      if (stream.status === "fulfilled" && stream.value) this.stream = stream.value;
      // Stopped meanwhile: what has just opened is closed at once.
      if (this.closed) return this.release();
      if (decoder.status === "rejected") throw decoder.reason;
      if (stream.status === "rejected") throw stream.reason;
      this.sentMs = 0;
      this.arrivals = [];
      this.forget();
      if (stream.value) void this.transcribe(stream.value);
    } finally {
      this.opening = false;
    }
  }

  /** Hands on what waited for `open`. */
  flush(): void {
    for (const { sequence, packet, at } of this.queued.splice(0)) this.decode(sequence, packet, at);
  }

  frame(sequence: number, packet: Uint8Array): void {
    if (this.closed) return;
    this.speech();
    const at = performance.now();
    if (this.opening || !this.stream || this.queued.length) {
      this.queued.push({ sequence, packet: new Uint8Array(packet), at });
      if (this.queued.length > MAX_QUEUED_FRAMES) this.queued.shift();
      return;
    }
    this.decode(sequence, packet, at);
  }

  /** The client heard someone, or sent audio: a recogniser that is not there comes back. */
  speech(): void {
    if (this.closed) return;
    const now = this.context.now();
    this.lastSpeechAt = now;
    if (this.stream || this.opening || now - this.failedAt < REOPEN_AFTER_MS) return;
    const resumed = this.paused;
    this.paused = false;
    void this.open().then(
      () => {
        if (this.closed) return;
        if (resumed) this.log("asr_resumed");
        this.flush();
      },
      (error) => this.fail("asr_open_failed", error),
    );
  }

  /** After a long silence the recogniser stream is closed; the session goes on. */
  pauseIfSilent(silenceMs: number): void {
    if (this.closed || !this.stream) return;
    if (this.context.now() - this.lastSpeechAt < silenceMs) return;
    this.paused = true;
    this.dropStream();
    this.log("asr_paused");
  }

  /** The recogniser stream, if one is open. */
  get recogniser(): AsrStream | null {
    return this.stream;
  }

  close(): void {
    this.closed = true;
    this.release();
  }

  private release(): void {
    this.queued = [];
    this.arrivals = [];
    this.forget();
    this.dropStream();
    this.decoder?.free();
    this.decoder = null;
  }

  private dropStream(): void {
    const stream = this.stream;
    this.stream = null;
    this.segment = null;
    void stream?.close().catch((error) => this.log("asr_failed", { code: errorCode(error) }));
  }

  private fail(event: string, error: unknown): void {
    if (this.closed) return;
    this.failedAt = this.context.now();
    this.queued = [];
    this.dropStream();
    this.log(event, { code: errorCode(error) });
    this.context.unavailable();
  }

  private decode(sequence: number, packet: Uint8Array, receivedAt: number): void {
    const stream = this.stream;
    if (!stream || !this.decoder) return;
    let decoded: Decoded | null = null;
    try {
      decoded = this.decoder.decode(sequence, packet);
    } catch (error) {
      this.log("decode_failed", { code: errorCode(error) });
    }
    if (!decoded) {
      if (!this.reportedBadPacket) this.log("decode_failed", { code: "bad_packet" });
      this.reportedBadPacket = true;
      return;
    }
    if (decoded.concealed) this.log("frames_concealed", { count: decoded.concealed });
    const covered = this.context.audio?.(decoded.pcm, receivedAt) === true;
    if (!covered) this.coveredMs = this.unsentMs = 0;
    for (const heard of decoded.pcm) {
      const pcm = covered ? this.silence(heard.byteLength) : heard;
      if (!pcm) continue;
      if (this.context.keep) this.hold(pcm);
      this.sentMs += pcm.byteLength / BYTES_PER_MS;
      this.arrivals.push({ endMs: this.sentMs, at: performance.now() });
      if (this.arrivals.length > MAX_ARRIVALS) this.arrivals.shift();
      void stream.send(pcm).catch((error) => this.log("asr_failed", { code: errorCode(error) }));
    }
  }

  private hold(pcm: Uint8Array): void {
    this.kept.push({ startMs: this.sentMs, pcm: new Uint8Array(pcm) });
    while ((this.kept[0]?.startMs ?? this.sentMs) < this.sentMs - KEPT_MS)
      this.kept.shift()?.pcm.fill(0);
  }

  private forget(): void {
    for (const { pcm } of this.kept) pcm.fill(0);
    this.kept = [];
  }

  /** A copy of the held audio between two offsets of the stream; null when none is. */
  private clip(fromMs: number, toMs: number): Uint8Array | null {
    const wanted = this.kept.filter(
      ({ startMs, pcm }) => startMs < toMs && startMs + pcm.byteLength / BYTES_PER_MS > fromMs,
    );
    return wanted.length ? new Uint8Array(Buffer.concat(wanted.map(({ pcm }) => pcm))) : null;
  }

  /** What goes to the recogniser in place of covered audio: silence, or nothing. */
  private silence(bytes: number): Uint8Array | null {
    const ms = bytes / BYTES_PER_MS;
    this.coveredMs += ms;
    if (this.coveredMs <= COVERED_SILENCE_MS) return new Uint8Array(bytes);
    this.unsentMs += ms;
    if (this.unsentMs < COVERED_KEEPALIVE_MS) return null;
    this.unsentMs = 0;
    return new Uint8Array(bytes);
  }

  private async transcribe(stream: AsrStream): Promise<void> {
    try {
      for await (const result of stream.results()) {
        if (this.stream !== stream) return;
        this.line(result);
      }
      if (this.stream === stream) this.fail("asr_failed", new Error("ended"));
    } catch (error) {
      if (this.stream === stream) this.fail("asr_failed", error);
    }
  }

  private line(result: AsrResult): void {
    if (!result.text) return;
    this.segment ??= { id: newId("seg"), partialLogged: false };
    const segment = this.segment;
    const final = result.kind === "final";
    if (final) this.segment = null;
    const payload: TranscriptLinePayload = {
      segment_id: segment.id,
      speaker: this.speaker(result),
      text: result.text,
      language: result.language,
      at: new Date().toISOString(),
      final,
    };
    this.context.line(payload);
    try {
      this.context.heard({
        line: payload,
        source: this.context.source,
        words: result.words,
        ago: (endMs) => this.since(endMs),
        ...(this.context.keep && final
          ? {
              audio: () => {
                const first = result.words[0];
                const last = result.words.at(-1);
                return first && last ? this.clip(first.startMs, last.endMs) : null;
              },
            }
          : {}),
      });
    } catch (error) {
      // A fault of the fast path must not end recognition.
      this.log("fastpath_failed", { segment_id: segment.id, code: errorCode(error) });
    }
    // Stage timings (16.3): the first partial and the final of each sentence.
    if (!final && segment.partialLogged) return;
    segment.partialLogged = true;
    const ms = this.since(result.words.at(-1)?.endMs);
    this.log(final ? "asr_final" : "asr_partial", {
      segment_id: segment.id,
      chars: result.text.length,
      ...(ms === undefined ? {} : { ms }),
    });
  }

  /** Time from the arrival of the audio at `endMs` to now. */
  private since(endMs: number | undefined): number | undefined {
    // Offsets are rounded by recognisers: a millisecond of slack.
    if (endMs === undefined || endMs > this.sentMs + 1) return undefined;
    const arrival = this.arrivals.find((entry) => entry.endMs >= endMs - 1);
    return arrival && Math.round(performance.now() - arrival.at);
  }

  // A microphone is its owner (8.5). System audio is other people, never identified: only the
  // recogniser's numbering tells them apart (D-010).
  private speaker(result: AsrResult): TranscriptLinePayload["speaker"] {
    const { source, userId } = this.context;
    // A room's voices are told apart the same way; whose they are is the room's to say (room.ts).
    if (source === "mic") return { user_id: userId, label: userId };
    const counts = new Map<number, number>();
    for (const { speaker } of result.words)
      if (speaker !== undefined) counts.set(speaker, (counts.get(speaker) ?? 0) + 1);
    const most = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
    return { user_id: null, label: `Other speaker ${most + 1}` };
  }

  private log(event: string, fields: LogFields = {}): void {
    const { sessionId, source } = this.context;
    this.context.log(event, { session_id: sessionId, source, ...fields });
  }
}
