// Sessions and the stream socket (AGENTS.md 13.1, 13.2). State is held in memory (debt:
// Valkey-backed resume, 10.10). Audio frames are checked, counted and dropped: they are never
// kept, logged or written anywhere.
import { randomUUID } from "node:crypto";
import {
  type AudioSource,
  FRAME_HEADER_BYTES,
  FRAME_SOURCE,
  PROTOCOL_VERSION,
  type Profile,
  type ServerEvent,
  type SessionMode,
  type SessionStatus,
  validateClientMessage,
  validateServerEvent,
} from "@ignis/contracts";
import { FakeAsrStream } from "../asr/fake.ts";
import type { AsrAdapter, AsrStream } from "../asr/types.ts";
import type { Identity } from "../auth.ts";
import { errorCode, type Log } from "../log.ts";

const LANGUAGE_PAIR = "en__pt-BR";
const KEYTERMS = ["Ignis"];
const CLOSE_REPLACED = 4001;
const SOCKET_OPEN = 1;
const CLOSE_EXPIRED = 1000;
/** Sessions a user may hold that are not stopped. */
export const MAX_LIVE_SESSIONS_PER_USER = 5;
/** Stopped sessions kept per user, so that a repeated stop still finds its session. */
export const MAX_STOPPED_SESSIONS_PER_USER = 5;
export const STOPPED_SESSION_TTL_MS = 60_000;
/** For a session without a socket: never connected, or disconnected and not back. */
export const UNCONNECTED_SESSION_TTL_MS = 5 * 60_000;
export const SESSION_SWEEP_MS = 30_000;
/** System audio carries other people, who are never identified by voice (8.5). */
const OTHER_SPEAKER = { user_id: null, label: "Other speaker 1" };

export const newId = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "")}`;

/** What a connection needs of its socket. */
export interface Socket {
  readonly readyState: number;
  send(data: string): unknown;
  close(code?: number, reason?: string): void;
}

interface Capture {
  mode: SessionMode;
  profile: Profile;
  streams: Map<AudioSource, AsrStream>;
}

export interface Session {
  readonly id: string;
  readonly companyId: string;
  readonly userId: string;
  stoppedAt: number | null;
  /** Since when it has had no socket; null while one is attached. */
  unconnectedSince: number | null;
  connection: Connection | null;
}

/** Counts only, across all sessions. */
export interface FrameCounters {
  accepted: number;
  rejected: number;
}

interface Context {
  asr: AsrAdapter;
  log: Log;
  frames: FrameCounters;
  now: () => number;
}

function expired(session: Session, now: number): boolean {
  const { stoppedAt, unconnectedSince } = session;
  if (stoppedAt !== null) return now - stoppedAt >= STOPPED_SESSION_TTL_MS;
  return unconnectedSince !== null && now - unconnectedSince >= UNCONNECTED_SESSION_TTL_MS;
}

/** One socket. `seq` increases by one per socket (13.1). */
export class Connection {
  private seq = 0;
  private capture: Capture | null = null;
  /** Changes on every start and stop, so that a start still opening cannot outlive a stop. */
  private generation = 0;
  private starting = false;
  private readonly reported = new Set<string>();
  private readonly session: Session;
  private readonly socket: Socket;
  private readonly context: Context;

  constructor(session: Session, socket: Socket, context: Context) {
    this.session = session;
    this.socket = socket;
    this.context = context;
  }

  /** A message from the socket: text is a client message, binary is an audio frame. */
  receive(data: string | Buffer): void {
    if (this.session.connection !== this) return;
    // Nothing thrown here may reach Bun, which would print it.
    const failed = (error: unknown) =>
      this.context.log("socket_error", { session_id: this.session.id, code: errorCode(error) });
    try {
      if (typeof data === "string") this.message(data).catch(failed);
      else this.frame(data);
    } catch (error) {
      failed(error);
    }
  }

  /** The socket is gone, whoever closed it. Only the numeric close code is logged. */
  closed(code: number): void {
    this.endCapture();
    if (this.session.connection === this) {
      this.session.connection = null;
      this.session.unconnectedSince = this.context.now();
    }
    this.context.log("socket_closed", { session_id: this.session.id, code: String(code) });
  }

  get active(): boolean {
    return this.capture !== null;
  }

  /** The fake recogniser stream of a declared source, for the dev "say" path. */
  fakeStream(source: AudioSource): FakeAsrStream | null {
    const stream = this.capture?.streams.get(source);
    return stream instanceof FakeAsrStream ? stream : null;
  }

  replace(): void {
    this.endCapture();
    this.socket.close(CLOSE_REPLACED, "replaced");
  }

  /** The session is being evicted. */
  expire(): void {
    this.endCapture();
    this.socket.close(CLOSE_EXPIRED, "expired");
  }

  /** Ends capture for good: a session.stop message or POST /sessions/{id}/stop. */
  stop(): void {
    this.session.stoppedAt ??= this.context.now();
    const capture = this.endCapture();
    if (capture) this.sendState("stopped", capture);
  }

  private endCapture(): Capture | null {
    this.generation++;
    this.starting = false;
    this.reported.clear();
    const capture = this.capture;
    this.capture = null;
    for (const stream of capture?.streams.values() ?? []) void stream.close();
    return capture;
  }

  private emit(event: Pick<ServerEvent, "type" | "payload">): void {
    if (this.socket.readyState !== SOCKET_OPEN) return;
    const envelope = {
      v: PROTOCOL_VERSION,
      event_id: newId("evt"),
      seq: this.seq + 1,
      type: event.type,
      session_id: this.session.id,
      at: new Date().toISOString(),
      payload: event.payload,
    };
    if (!validateServerEvent(envelope)) {
      this.context.log("invalid_event", { session_id: this.session.id });
      return;
    }
    this.seq++;
    this.socket.send(JSON.stringify(envelope));
  }

  /** Messages are fixed strings: nothing the client sent is echoed back. */
  private error(code: string, message: string): void {
    this.context.log("stream_error", { session_id: this.session.id, code });
    this.emit({ type: "error", payload: { code, message } });
  }

  private frame(data: Buffer): void {
    const capture = this.capture;
    const source = data.length > FRAME_HEADER_BYTES ? data[0] : undefined;
    const declared =
      (source === FRAME_SOURCE.mic && capture?.streams.has("mic")) ||
      (source === FRAME_SOURCE.system && capture?.streams.has("system"));
    if (declared) {
      // M0 has no Opus decoder: the packet is dropped here.
      this.context.frames.accepted++;
      return;
    }
    this.context.frames.rejected++;
    const code = capture ? "invalid_frame" : "not_active";
    // Frames arrive 50 times a second: report each problem once between starts and stops.
    if (this.reported.has(code)) return;
    this.reported.add(code);
    this.error(
      code,
      capture
        ? "not an audio frame of a declared source"
        : "audio is accepted only between start and stop",
    );
  }

  private async message(raw: string): Promise<void> {
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      // The parser's message quotes the input: it is discarded.
      return this.error("invalid_message", "not valid JSON");
    }
    if (!validateClientMessage(data))
      return this.error("invalid_message", "not a client message of the contract");
    if (data.type === "session.stop") {
      this.context.log("session_stopped", { session_id: this.session.id });
      return this.stop();
    }
    // vad, doa, card.feedback and interrupt are accepted and ignored in M0.
    if (data.type !== "session.start") return;
    if (this.session.stoppedAt !== null)
      return this.error("session_stopped", "the session was stopped");
    if (this.capture || this.starting)
      return this.error("already_started", "the session is already active");

    const { mode, profile, sources } = data;
    const generation = ++this.generation;
    this.starting = true;
    const streams = new Map<AudioSource, AsrStream>();
    const discard = () => {
      for (const stream of streams.values()) void stream.close();
    };
    try {
      for (const source of new Set(sources))
        streams.set(source, await this.context.asr.open(LANGUAGE_PAIR, KEYTERMS));
    } catch (error) {
      discard();
      if (generation !== this.generation) return;
      this.starting = false;
      this.context.log("asr_open_failed", { session_id: this.session.id, code: errorCode(error) });
      return this.error("asr_unavailable", "speech recognition is not available");
    }
    if (generation !== this.generation) return discard();
    this.starting = false;
    this.capture = { mode, profile, streams };
    this.reported.clear();
    for (const [source, stream] of streams) void this.transcribe(source, stream, generation);
    this.context.log("session_started", { session_id: this.session.id, count: streams.size });
    this.sendState("active", this.capture);
  }

  private sendState(status: SessionStatus, capture: Capture): void {
    const { userId } = this.session;
    this.emit({
      type: "session.state",
      payload: {
        status,
        mode: capture.mode,
        profile: capture.profile,
        meeting_id: null,
        // No user records in M0: the id stands in for the display name.
        participants: [{ user_id: userId, display_name: userId, on_ignis: true }],
      },
    });
  }

  // transcript.line goes to the session owner's socket only (13.2). A microphone is its owner
  // (8.5). System audio is other people: their sentences are unattributed and not kept (8.4).
  private async transcribe(
    source: AudioSource,
    stream: AsrStream,
    generation: number,
  ): Promise<void> {
    const { userId } = this.session;
    const speaker = source === "system" ? OTHER_SPEAKER : { user_id: userId, label: userId };
    try {
      for await (const result of stream.results()) {
        if (generation !== this.generation) return;
        this.context.log("transcript_line", {
          session_id: this.session.id,
          chars: result.text.length,
        });
        this.emit({
          type: "transcript.line",
          payload: {
            segment_id: newId("seg"),
            speaker,
            text: result.text,
            language: result.language,
            at: new Date().toISOString(),
            final: result.kind === "final",
          },
        });
      }
    } catch (error) {
      this.context.log("asr_failed", { session_id: this.session.id, code: errorCode(error) });
    }
  }
}

export class Sessions {
  private readonly all = new Map<string, Session>();
  readonly frames: FrameCounters = { accepted: 0, rejected: 0 };
  private readonly context: Context;

  constructor(asr: AsrAdapter, log: Log, now: () => number = Date.now) {
    this.context = { asr, log, frames: this.frames, now };
  }

  get size(): number {
    return this.all.size;
  }

  /** Null when the user already holds as many live sessions as allowed. */
  create(identity: Identity): Session | null {
    this.sweep();
    const own = [...this.all.values()].filter(
      (s) => s.companyId === identity.company_id && s.userId === identity.user_id,
    );
    const stopped = own
      .filter((s) => s.stoppedAt !== null)
      .sort((a, b) => (a.stoppedAt ?? 0) - (b.stoppedAt ?? 0));
    for (const old of stopped.slice(0, -MAX_STOPPED_SESSIONS_PER_USER)) this.evict(old);
    if (own.length - stopped.length >= MAX_LIVE_SESSIONS_PER_USER) return null;
    const session: Session = {
      id: newId("ses"),
      companyId: identity.company_id,
      userId: identity.user_id,
      stoppedAt: null,
      unconnectedSince: this.context.now(),
      connection: null,
    };
    this.all.set(session.id, session);
    return session;
  }

  /** 404 outside the company (its existence is not revealed), 403 for a colleague's session. */
  find(id: string, identity: Identity): Session | 403 | 404 {
    const session = this.all.get(id);
    if (!session || session.companyId !== identity.company_id) return 404;
    if (expired(session, this.context.now())) {
      this.evict(session);
      return 404;
    }
    return session.userId === identity.user_id ? session : 403;
  }

  /** Evicts what has outlived its time limit. */
  sweep(): void {
    const now = this.context.now();
    for (const session of this.all.values()) if (expired(session, now)) this.evict(session);
  }

  private evict(session: Session): void {
    this.all.delete(session.id);
    session.connection?.expire();
    this.context.log("session_evicted", { session_id: session.id });
  }

  /** One socket per session: a new one replaces the old one, which stops capturing. */
  attach(session: Session, socket: Socket): Connection {
    session.connection?.replace();
    session.connection = new Connection(session, socket, this.context);
    session.unconnectedSince = null;
    return session.connection;
  }

  stop(session: Session): void {
    session.stoppedAt ??= this.context.now();
    session.connection?.stop();
  }
}
