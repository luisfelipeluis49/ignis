// The practice service (AGENTS.md 7.11, 10.10, D-021): the stream socket of practice sessions,
// with the framing and envelope of 13.1. Microphone audio goes to the recogniser and the turn
// detector and is never kept; development mode is off and failures are logged by code only.
import {
  type DevSayRequest,
  decodeFrame,
  encodeFrame,
  FRAME_SOURCE,
  PROTOCOL_VERSION,
  type ServerEvent,
  type SessionStartMessage,
  type SessionStatus,
  validateClientMessage,
  validateDevSayRequest,
  validateServerEvent,
} from "@ignis/contracts";
import type { AsrAdapter } from "../asr/types.ts";
import { bearer, type Identity } from "../auth.ts";
import type { IgnisEnv, TtsVoices } from "../config.ts";
import { newId } from "../gateway/ids.ts";
import { Source } from "../gateway/source.ts";
import { errorCode, type Log } from "../log.ts";
import type { ModelPort, PracticeRequest } from "../models/types.ts";
import type { TtsPort } from "../tts/types.ts";
import type { PracticeLog } from "./log.ts";
import { PracticeLoop } from "./loop.ts";
import type { PracticeSessions } from "./registry.ts";
import { SmartTurnDetector } from "./turn.ts";
import type { VoiceModels } from "./voice.ts";

const CLOSE_REPLACED = 4001;
const SOCKET_OPEN = 1;
const MAX_SOCKET_MESSAGE_BYTES = 8 * 1024;
const MAX_BODY_BYTES = 16 * 1024;

export interface PracticeServerOptions {
  env: IgnisEnv;
  signingKey: string;
  sessions: PracticeSessions;
  asr: AsrAdapter;
  model: ModelPort;
  tts: TtsPort;
  voices: TtsVoices;
  /** Null: the fake detector, for which every final transcript ends a turn. */
  voiceModels: VoiceModels | null;
  /** The request of the opening line: the scene, from the person's history (7.5). */
  scene(identity: Identity, session_id: string): Promise<PracticeRequest>;
  log: Log;
  practiceLog: PracticeLog;
  /** Time one packet takes to play; tests set 0. */
  frameMs?: number;
}

interface Socket {
  readonly readyState: number;
  send(data: string | Uint8Array): unknown;
  close(code?: number, reason?: string): void;
}

class Connection {
  private seq = 0;
  private down = 0;
  private source: Source | null = null;
  private loop: PracticeLoop | null = null;
  private starting = false;
  private ended = false;
  private lastSequence: number | null = null;
  private reported = false;
  private readonly options: PracticeServerOptions;
  private readonly identity: Identity;
  private readonly sessionId: string;
  private readonly socket: Socket;

  constructor(
    options: PracticeServerOptions,
    identity: Identity,
    sessionId: string,
    socket: Socket,
  ) {
    this.options = options;
    this.identity = identity;
    this.sessionId = sessionId;
    this.socket = socket;
  }

  receive(data: string | Buffer): void {
    const failed = (error: unknown) =>
      this.options.log("socket_error", { session_id: this.sessionId, code: errorCode(error) });
    try {
      if (typeof data === "string") this.message(data).catch(failed);
      else this.frame(data);
    } catch (error) {
      failed(error);
    }
  }

  /** A dev sentence, as if the recogniser had heard it and the turn had ended. */
  say(text: string): boolean {
    if (!this.loop) return false;
    this.loop.final(text, newId("seg"), true);
    return true;
  }

  close(): void {
    this.ended = true;
    this.source?.close();
    this.source = null;
    this.loop?.close();
    this.loop = null;
  }

  replace(): void {
    this.close();
    this.socket.close(CLOSE_REPLACED, "replaced");
  }

  private emit(event: Pick<ServerEvent, "type" | "payload">): void {
    if (this.socket.readyState !== SOCKET_OPEN) return;
    const envelope = {
      v: PROTOCOL_VERSION,
      event_id: newId("evt"),
      seq: this.seq + 1,
      type: event.type,
      session_id: this.sessionId,
      at: new Date().toISOString(),
      payload: event.payload,
    };
    if (!validateServerEvent(envelope)) {
      this.options.log("invalid_event", { session_id: this.sessionId });
      return;
    }
    this.seq++;
    this.socket.send(JSON.stringify(envelope));
  }

  private error(code: string, message: string): void {
    this.options.log("stream_error", { session_id: this.sessionId, code });
    this.emit({ type: "error", payload: { code, message } });
  }

  private state(status: SessionStatus): void {
    const { user_id } = this.identity;
    this.emit({
      type: "session.state",
      payload: {
        status,
        mode: "practice",
        profile: "team",
        meeting_id: null,
        participants: [{ user_id, display_name: user_id, on_ignis: true }],
      },
    });
  }

  private frame(data: Buffer): void {
    let frame: ReturnType<typeof decodeFrame> | undefined;
    try {
      frame = decodeFrame(data);
    } catch {
      // Reported below.
    }
    if (this.source && frame?.source === FRAME_SOURCE.mic) {
      // A duplicate or an older frame is dropped.
      if (this.lastSequence !== null && frame.sequence <= this.lastSequence) return;
      this.lastSequence = frame.sequence;
      this.source.frame(frame.sequence, frame.packet);
      return;
    }
    if (this.reported) return;
    this.reported = true;
    if (this.source) this.error("invalid_frame", "not a microphone frame");
    else this.error("not_active", "audio is accepted only between start and stop");
  }

  private async message(raw: string): Promise<void> {
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      return this.error("invalid_message", "not valid JSON");
    }
    if (!validateClientMessage(data))
      return this.error("invalid_message", "not a client message of the contract");
    switch (data.type) {
      case "session.start":
        return this.start(data);
      case "session.stop": {
        const active = this.loop !== null;
        this.close();
        await this.options.sessions.end(this.sessionId);
        this.options.log("session_stopped", { session_id: this.sessionId });
        if (active) this.state("stopped");
        return;
      }
      case "vad":
        if (data.speaking && data.source === "mic") this.source?.speech();
        return;
      case "interrupt":
        this.loop?.interrupt();
        return;
      // card.feedback and doa mean nothing in practice.
    }
  }

  private async start(message: SessionStartMessage): Promise<void> {
    const { mode, profile, meeting_hint, sources } = message;
    if (
      mode !== "practice" ||
      profile !== "team" ||
      meeting_hint.calendar_event_id !== null ||
      meeting_hint.join_code !== null ||
      sources.length !== 1 ||
      sources[0] !== "mic"
    )
      return this.error("invalid_message", "not the session.start of a practice");
    if (this.ended) return this.error("session_stopped", "the session was stopped");
    if (this.starting) return this.error("already_started", "the session is already active");
    this.starting = true;
    const { options, sessionId } = this;
    const { user_id } = this.identity;
    // The recogniser's stream, with what it is given also going to the turn detector.
    const tapped: AsrAdapter = {
      open: async (pair, keyterms) => {
        const stream = await options.asr.open(pair, keyterms);
        return {
          send: (pcm) => {
            this.loop?.hear(pcm);
            return stream.send(pcm);
          },
          results: () => stream.results(),
          close: () => stream.close(),
        };
      },
    };
    const source = new Source({
      sessionId,
      userId: user_id,
      source: "mic",
      asr: tapped,
      log: options.log,
      now: Date.now,
      line: ({ final, text, segment_id }) => {
        if (final) this.loop?.final(text, segment_id);
        else this.loop?.partial();
      },
      heard: () => {},
      unavailable: () => this.error("asr_unavailable", "speech recognition is not available"),
    });
    // Audio that follows session.start waits here until everything is open.
    this.source = source;
    let request: PracticeRequest;
    try {
      [request] = await Promise.all([options.scene(this.identity, sessionId), source.open()]);
    } catch (error) {
      options.log("practice_start_failed", { session_id: sessionId, code: errorCode(error) });
      source.close();
      this.source = null;
      this.starting = false;
      return this.error("practice_unavailable", "the practice could not start");
    }
    if (this.ended) return source.close();
    const models = options.voiceModels;
    this.loop = new PracticeLoop({
      request,
      model: options.model,
      tts: options.tts,
      voices: options.voices,
      emit: (event) => this.emit(event),
      audio: (packet) => {
        if (this.socket.readyState === SOCKET_OPEN)
          this.socket.send(encodeFrame(FRAME_SOURCE.down, this.down++, packet));
      },
      log: options.practiceLog,
      ...(models ? { detector: (events) => new SmartTurnDetector(models, events) } : {}),
      ...(options.frameMs === undefined ? {} : { frameMs: options.frameMs }),
    });
    options.log("session_started", { session_id: sessionId });
    this.state("active");
    this.loop.start();
    source.flush();
  }
}

interface SocketData {
  identity: Identity;
  sessionId: string;
  connection?: Connection;
}

const status = (code: number) => new Response(null, { status: code });

export function createPracticeServer(options: PracticeServerOptions) {
  const { env, signingKey, sessions, log } = options;
  const live = new Map<string, Connection>();

  /** The session, for its owner only: 404 outside the company, 403 for a colleague. */
  async function find(request: Request, sessionId: string): Promise<Identity | number> {
    const identity = bearer(request.headers.get("authorization") ?? undefined, signingKey);
    if (!identity) return 401;
    const owner = await sessions.find(sessionId);
    if (!owner || owner.company_id !== identity.company_id) return 404;
    return owner.user_id === identity.user_id ? identity : 403;
  }

  async function say(request: Request, sessionId: string): Promise<Response> {
    const identity = await find(request, sessionId);
    if (typeof identity === "number") return status(identity);
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return status(413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return status(400);
    }
    if (!validateDevSayRequest(body)) return status(422);
    const { text, speaker_user_id, source } = body as DevSayRequest;
    if (source !== "mic" || speaker_user_id !== identity.user_id) return status(409);
    return status(live.get(sessionId)?.say(text) ? 204 : 409);
  }

  async function handle(request: Request, server: Bun.Server<SocketData>) {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/v1/health") return status(200);
    const dev = /^\/v1\/dev\/sessions\/([0-9a-f-]+)\/say$/i.exec(url.pathname);
    if (env === "dev" && dev?.[1] && request.method === "POST") return say(request, dev[1]);
    if (url.pathname !== "/v1/stream" || !request.headers.has("upgrade")) return status(404);
    const sessionId = url.searchParams.get("session") ?? "";
    const identity = await find(request, sessionId);
    if (typeof identity === "number") return status(identity);
    await sessions.connected(sessionId);
    return server.upgrade(request, { data: { identity, sessionId } }) ? undefined : status(400);
  }

  let server: Bun.Server<SocketData> | undefined;

  return {
    /** Returns the port, which differs from the one asked for when that was 0. */
    listen(hostname: string, port: number): number {
      server = Bun.serve<SocketData>({
        hostname,
        port,
        development: false,
        maxRequestBodySize: 1024 * 1024,
        fetch: (request, instance) =>
          handle(request, instance).catch((error) => {
            log("http_error", { status: 500, code: errorCode(error) });
            return status(500);
          }),
        error(error) {
          log("http_error", { status: 500, code: errorCode(error) });
          return status(500);
        },
        websocket: {
          perMessageDeflate: false,
          maxPayloadLength: MAX_SOCKET_MESSAGE_BYTES,
          open(socket) {
            const { identity, sessionId } = socket.data;
            // One socket per session: a new one replaces the old one.
            live.get(sessionId)?.replace();
            socket.data.connection = new Connection(options, identity, sessionId, socket);
            live.set(sessionId, socket.data.connection);
            log("socket_opened", { session_id: sessionId });
          },
          message(socket, data) {
            socket.data.connection?.receive(data);
          },
          close(socket, code) {
            const { connection, sessionId } = socket.data;
            connection?.close();
            if (live.get(sessionId) === connection) live.delete(sessionId);
            log("socket_closed", { session_id: sessionId, code: String(code) });
          },
        },
      });
      return server.port as number;
    },
    async close(): Promise<void> {
      for (const connection of live.values()) connection.close();
      live.clear();
      await server?.stop(true);
    },
  };
}
