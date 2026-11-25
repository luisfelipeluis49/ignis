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
import type { RawData, WebSocket } from "ws";
import { FakeAsrStream } from "../asr/fake.ts";
import type { AsrAdapter, AsrStream } from "../asr/types.ts";
import type { Identity } from "../auth.ts";
import { errorCode, type Log } from "../log.ts";

const LANGUAGE_PAIR = "en__pt-BR";
const KEYTERMS = ["Ignis"];
const CLOSE_REPLACED = 4001;

export const newId = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "")}`;

interface Capture {
  mode: SessionMode;
  profile: Profile;
  streams: Map<AudioSource, AsrStream>;
}

export interface Session {
  readonly id: string;
  readonly companyId: string;
  readonly userId: string;
  stopped: boolean;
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
  private readonly socket: WebSocket;
  private readonly context: Context;

  constructor(session: Session, socket: WebSocket, context: Context) {
    this.session = session;
    this.socket = socket;
    this.context = context;
    socket.on("message", (data: RawData, isBinary: boolean) => {
      if (session.connection !== this) return;
      if (isBinary) this.frame(data as Buffer);
      else void this.message(data.toString());
    });
    socket.on("close", () => {
      this.endCapture();
      if (session.connection === this) session.connection = null;
      context.log("socket_closed", { session_id: session.id });
    });
    // ws closes the socket itself after a protocol error.
    socket.on("error", (error) =>
      context.log("socket_error", { session_id: session.id, code: errorCode(error) }),
    );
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

  /** Ends capture for good: a session.stop message or POST /sessions/{id}/stop. */
  stop(): void {
    this.session.stopped = true;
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
    if (this.socket.readyState !== this.socket.OPEN) return;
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
    if (this.session.stopped) return this.error("session_stopped", "the session was stopped");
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
    for (const stream of streams.values()) void this.transcribe(stream, generation);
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

  // transcript.line goes to the speaker's own socket only (13.2): every stream of this
  // connection belongs to the session's user.
  private async transcribe(stream: AsrStream, generation: number): Promise<void> {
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
            speaker: { user_id: this.session.userId, label: this.session.userId },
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
  // Debt: stopped sessions are never evicted.
  private readonly all = new Map<string, Session>();
  readonly frames: FrameCounters = { accepted: 0, rejected: 0 };
  private readonly context: Context;

  constructor(asr: AsrAdapter, log: Log) {
    this.context = { asr, log, frames: this.frames };
  }

  create(identity: Identity): Session {
    const session: Session = {
      id: newId("ses"),
      companyId: identity.company_id,
      userId: identity.user_id,
      stopped: false,
      connection: null,
    };
    this.all.set(session.id, session);
    return session;
  }

  /** 404 outside the company (its existence is not revealed), 403 for a colleague's session. */
  find(id: string, identity: Identity): Session | 403 | 404 {
    const session = this.all.get(id);
    if (!session || session.companyId !== identity.company_id) return 404;
    return session.userId === identity.user_id ? session : 403;
  }

  /** One socket per session: a new one replaces the old one, which stops capturing. */
  attach(session: Session, socket: WebSocket): void {
    session.connection?.replace();
    session.connection = new Connection(session, socket, this.context);
  }

  stop(session: Session): void {
    session.stopped = true;
    session.connection?.stop();
  }
}
