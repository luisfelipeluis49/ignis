// The practice service (AGENTS.md 7.11, 10.10, D-021): the stream socket of practice sessions,
// with the framing and envelope of 13.1. Microphone audio goes to the recogniser and the turn
// detector and is never kept; development mode is off and failures are logged by code only.
import {
  type ClientMessage,
  type DevSayRequest,
  decodeFrame,
  encodeFrame,
  FRAME_SOURCE,
  type LearningEvent,
  PROTOCOL_VERSION,
  type ServerEvent,
  type SessionStartMessage,
  type SessionStatus,
  type TranscriptLinePayload,
  validateClientMessage,
  validateDevSayRequest,
  validateServerEvent,
} from "@ignis/contracts";
import { FakeAsrStream } from "../asr/fake.ts";
import type { AsrAdapter, AsrStream } from "../asr/types.ts";
import type { Identity } from "../auth.ts";
import type { IgnisEnv, TtsVoices } from "../config.ts";
import { authenticate, type Caller, type People, socketCredentials } from "../gateway/auth.ts";
import { keepsText } from "../gateway/client.ts";
import { devLanguage } from "../gateway/devlanguage.ts";
import { endedAt, type Heard } from "../gateway/fastpath.ts";
import { newId } from "../gateway/ids.ts";
import type { Person } from "../gateway/participants.ts";
import type { TokenRevocation } from "../gateway/revocation.ts";
import { notServedYet, SESSION_SWEEP_MS } from "../gateway/sessions.ts";
import { Source } from "../gateway/source.ts";
import { errorCode, type Log } from "../log.ts";
import { recalledInPractice } from "../memory/index.ts";
import type { ModelPort, PracticeRequest } from "../models/types.ts";
import { WrongRegion } from "../region.ts";
import type { TtsPort } from "../tts/types.ts";
import type { Job, Notification, Publisher } from "../workers/queue.ts";
import type { PracticeLog } from "./log.ts";
import { type Clock, HARD_STOP_MS, PracticeLoop, SYSTEM_CLOCK } from "./loop.ts";
import { PRACTICE_STREAM_PATH, type PracticeSessions } from "./registry.ts";
import { SmartTurnDetector } from "./turn.ts";
import { MAX_SESSIONS, type VoiceModels } from "./voice.ts";

const CLOSE_REPLACED = 4001;
/** As the gateway's for a session it ends. */
const CLOSE_EXPIRED = 1000;
const SOCKET_OPEN = 1;
const MAX_SOCKET_MESSAGE_BYTES = 8 * 1024;
const MAX_BODY_BYTES = 16 * 1024;

export interface PracticeServerOptions {
  env: IgnisEnv;
  signingKey: string;
  /** The deployment's: another region's company is refused (D-099). */
  region: string;
  /** Who may act, read on every request and socket. */
  people: People;
  sessions: PracticeSessions;
  asr: AsrAdapter;
  model: ModelPort;
  tts: TtsPort;
  voices: TtsVoices;
  /** Null: the fake detector, for which every final transcript ends a turn. */
  voiceModels: VoiceModels | null;
  /** The request of the opening line: the scene, from the person's history (7.5). */
  scene(identity: Identity, session_id: string, person: Person): Promise<PracticeRequest>;
  log: Log;
  practiceLog: PracticeLog;
  /** The slow path: the person's own sentences and what they recalled. Without it, neither. */
  queue?: Publisher;
  clock?: Clock;
  /** Time one packet takes to play; tests set 0. */
  frameMs?: number;
  /** Live sessions this task takes; one more is refused with 503. */
  maxSessions?: number;
  /** Revoked bearer token store (`POST /v1/auth/sign-out`, D-110). */
  revocation?: TokenRevocation;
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
  /** Whether this client's sentences may be stored (D-085). */
  private keeps = false;
  private ended = false;
  private finishing = false;
  private recogniser: AsrStream | null = null;
  private request: PracticeRequest | null = null;
  private lastSequence: number | null = null;
  private reported = false;
  private readonly options: PracticeServerOptions;
  readonly identity: Identity;
  private readonly person: Person;
  private readonly sessionId: string;
  private readonly socket: Socket;
  private readonly prompted: Set<string>;

  constructor(
    options: PracticeServerOptions,
    { identity, account }: Caller,
    sessionId: string,
    socket: Socket,
    prompted: Set<string>,
  ) {
    this.prompted = prompted;
    this.options = options;
    this.identity = identity;
    this.person = account;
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

  /** The session is over, though its socket may still be open. */
  get over(): boolean {
    return this.ended;
  }

  /** A dev sentence, as if the fake recogniser had heard it. */
  say(text: string): boolean {
    if (!this.loop || !(this.recogniser instanceof FakeAsrStream)) return false;
    this.recogniser.inject(text, devLanguage(text));
    return true;
  }

  /** The session is over: by the person, by the feedback's end or by the time limit. */
  async finish(): Promise<void> {
    if (this.finishing) return;
    this.finishing = true;
    this.close();
    // Ended before it is announced: what comes next finds it gone.
    await this.options.sessions.end(this.sessionId);
    this.options.log("session_stopped", { session_id: this.sessionId });
    // Also when the scene never started: the client is waiting to hear that it is over.
    this.state("stopped");
  }

  notify({ type, payload }: Notification): void {
    this.emit({ type, payload } as Pick<ServerEvent, "type" | "payload">);
  }

  close(): void {
    this.ended = true;
    this.source?.close();
    this.source = null;
    this.loop?.close();
    this.loop = null;
    this.recogniser = null;
    this.request = null;
  }

  replace(): void {
    this.close();
    this.socket.close(CLOSE_REPLACED, "replaced");
  }

  /** The person may no longer act. */
  async expire(): Promise<void> {
    try {
      await this.finish();
    } finally {
      this.socket.close(CLOSE_EXPIRED, "expired");
    }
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
        participants: [{ user_id, display_name: this.person.display_name, on_ignis: true }],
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
    if (!validateClientMessage(data) || notServedYet(data as ClientMessage))
      return this.error("invalid_message", "not a client message of the contract");
    switch (data.type) {
      case "session.start":
        return this.start(data);
      case "session.stop":
        return this.finish();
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
      !sources.includes("mic")
    )
      return this.error("invalid_message", "not the session.start of a practice");
    if (this.ended) return this.error("session_stopped", "the session was stopped");
    if (this.starting) return this.error("already_started", "the session is already active");
    this.starting = true;
    this.keeps = keepsText(message.client);
    const { options, sessionId } = this;
    const { user_id } = this.identity;
    // The recogniser's stream, with what it is given also going to the turn detector.
    const tapped: AsrAdapter = {
      open: async (pair, keyterms) => {
        const stream = await options.asr.open(pair, keyterms);
        this.recogniser = stream;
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
      line: ({ final }: TranscriptLinePayload) => {
        if (!final) this.loop?.partial();
      },
      heard: (heard) => this.heard(heard),
      unavailable: () => this.error("asr_unavailable", "speech recognition is not available"),
    });
    // Audio that follows session.start waits here until everything is open.
    this.source = source;
    const clock = options.clock ?? SYSTEM_CLOCK;
    let request: PracticeRequest;
    let startedAt: number;
    try {
      startedAt = await options.sessions.started(sessionId, clock.now());
      if (clock.now() - startedAt >= HARD_STOP_MS) {
        await this.finish();
        return this.error("session_stopped", "the practice is over");
      }
      [request] = await Promise.all([
        options.scene(this.identity, sessionId, this.person),
        source.open(),
      ]);
    } catch (error) {
      options.log("practice_start_failed", { session_id: sessionId, code: errorCode(error) });
      source.close();
      this.source = null;
      this.starting = false;
      return this.error("practice_unavailable", "the practice could not start");
    }
    if (this.ended) return source.close();
    this.request = request;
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
      clock,
      startedAt,
      prompted: this.prompted,
      ended: (why) => {
        options.log("practice_ended", { session_id: sessionId, code: why });
        this.finish().catch((error) =>
          options.log("socket_error", { session_id: sessionId, code: errorCode(error) }),
        );
      },
      ...(models ? { detector: (events) => new SmartTurnDetector(models, events) } : {}),
      ...(options.frameMs === undefined ? {} : { frameMs: options.frameMs }),
    });
    options.log("session_started", { session_id: sessionId });
    this.state("active");
    this.loop.start();
    source.flush();
  }

  /**
   * A final sentence of the person's microphone. It is stored (mode practice) and a target word
   * said by themselves goes to the learning rules. Ignis's lines never leave this process (8.4).
   */
  private heard(heard: Heard): void {
    const { line, words } = heard;
    const { loop, request } = this;
    if (!line.final || !loop || !request) return;
    const { segment_id, text, language } = line;
    const result = loop.final(text, segment_id, false, language);
    if (!result) return;
    const { company_id, user_id } = this.identity;
    const ended_at = endedAt(heard);
    const said = { segment_id, source: "mic" as const, user_id, text, language, ended_at };
    const base = { scope: { company_id, user_id }, session_id: this.sessionId };
    const first = words[0];
    const last = words.at(-1);
    // Not stored for a client whose text is not kept (D-085); the learning still counts.
    if (this.keeps)
      this.publish({
        ...base,
        type: "sentence",
        sentence: {
          ...said,
          started_at: ended_at - (first && last ? Math.max(0, last.endMs - first.startMs) : 0),
          asr_confidence: words.length
            ? words.reduce((sum, word) => sum + word.confidence, 0) / words.length
            : null,
          mode: "practice",
        },
      });
    // The targets are cards in the learning language; the rules need no more of them.
    const cards = result.recalled.map(
      (expression) =>
        ({ user_id, expression, language: request.learning_language }) as LearningEvent,
    );
    const proposals = recalledInPractice([said], cards, user_id);
    if (proposals.length) this.publish({ ...base, type: "learning", proposals, heard: [] });
  }

  private publish(job: Job): void {
    this.options.queue
      ?.publish(job)
      .catch((error) =>
        this.options.log("queue_failed", { session_id: this.sessionId, code: errorCode(error) }),
      );
  }
}

interface SocketData {
  caller: Caller;
  sessionId: string;
  connection?: Connection;
}

const status = (code: number) => new Response(null, { status: code });

export function createPracticeServer(options: PracticeServerOptions) {
  const { env, signingKey, sessions, log, revocation } = options;
  const live = new Map<string, Connection>();
  const { maxSessions = MAX_SESSIONS } = options;
  /** Admitted, and their socket not open yet. */
  const opening = new Set<string>();
  const full = (sessionId: string) =>
    !live.has(sessionId) &&
    [...live.values()].filter((connection) => !connection.over).length + opening.size >=
      maxSessions;
  // The targets Ignis said, per session, so that a reconnect to this task still knows them.
  const prompted = new Map<string, Set<string>>();
  const promptedIn = (sessionId: string) => {
    let words = prompted.get(sessionId);
    if (!words) {
      words = new Set();
      prompted.set(sessionId, words);
      // No practice lasts longer, whether or not anybody ends it.
      setTimeout(() => prompted.delete(sessionId), HARD_STOP_MS).unref();
    }
    return words;
  };

  /** The session, for its owner only: 404 outside the company, 403 for a colleague. */
  async function find(
    request: Request,
    sessionId: string,
    header = request.headers.get("authorization"),
  ): Promise<Caller | number> {
    let caller: Caller | null;
    try {
      caller = await authenticate(
        header,
        signingKey,
        options.region,
        env,
        options.people,
        false,
        revocation,
      );
    } catch (error) {
      if (error instanceof WrongRegion) throw error;
      log("auth_unavailable", { code: errorCode(error) });
      return 503;
    }
    if (!caller) return 401;
    const owner = await sessions.find(sessionId);
    if (!owner || owner.company_id !== caller.identity.company_id) return 404;
    return owner.user_id === caller.identity.user_id ? caller : 403;
  }

  async function say(request: Request, sessionId: string): Promise<Response> {
    const caller = await find(request, sessionId);
    if (typeof caller === "number") return status(caller);
    const { identity } = caller;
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
    if (url.pathname !== PRACTICE_STREAM_PATH || !request.headers.has("upgrade"))
      return status(404);
    const sessionId = url.searchParams.get("session") ?? "";
    const { authorization, reply } = socketCredentials(request.headers);
    const caller = await find(request, sessionId, authorization);
    if (typeof caller === "number") return status(caller);
    await sessions.connected(sessionId);
    // A reconnect replaces its own socket, so it is never refused. No await up to the upgrade.
    if (full(sessionId)) {
      log("practice_full", { session_id: sessionId, status: 503 });
      return status(503);
    }
    if (!live.has(sessionId)) opening.add(sessionId);
    const data = { caller, sessionId };
    if (server.upgrade(request, { data, ...(reply ? { headers: reply } : {}) })) return undefined;
    opening.delete(sessionId);
    return status(400);
  }

  let server: Bun.Server<SocketData> | undefined;
  let sweeper: ReturnType<typeof setInterval> | undefined;

  /** Ends the practice of a person who was deactivated, as the gateway does their sessions. */
  async function recheck(): Promise<void> {
    for (const connection of [...live.values()]) {
      try {
        const account = await options.people({ ...connection.identity, role: "member" });
        if (account?.status !== "active") await connection.expire();
      } catch (error) {
        log("auth_unavailable", { code: errorCode(error) });
      }
    }
  }

  const failed = (error: unknown) => log("subscribe_failed", { code: errorCode(error) });
  // A session ended elsewhere: HTTP stop, or a newer practice of the same person.
  sessions
    .onEnded((sessionId) => {
      prompted.delete(sessionId);
      live
        .get(sessionId)
        ?.finish()
        .catch((error) => log("socket_error", { session_id: sessionId, code: errorCode(error) }));
    })
    .catch(failed);
  // The slow path's events, to that person's practice sockets (13.2).
  options.queue
    ?.subscribe((notification) => {
      for (const connection of live.values())
        if (
          connection.identity.company_id === notification.company_id &&
          connection.identity.user_id === notification.user_id
        )
          connection.notify(notification);
    })
    .catch(failed);

  return {
    recheck,
    /** Returns the port, which differs from the one asked for when that was 0. */
    listen(hostname: string, port: number): number {
      server = Bun.serve<SocketData>({
        hostname,
        port,
        development: false,
        maxRequestBodySize: 1024 * 1024,
        fetch: (request, instance) =>
          handle(request, instance).catch((error) => {
            if (error instanceof WrongRegion) {
              log("http_error", { status: 403, code: error.code });
              const body = {
                code: error.code,
                message: "this company is served in another region",
              };
              return Response.json(body, { status: 403 });
            }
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
            const { caller, sessionId } = socket.data;
            // One socket per session: a new one replaces the old one.
            live.get(sessionId)?.replace();
            const words = promptedIn(sessionId);
            socket.data.connection = new Connection(options, caller, sessionId, socket, words);
            live.set(sessionId, socket.data.connection);
            opening.delete(sessionId);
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
      sweeper = setInterval(() => void recheck(), SESSION_SWEEP_MS);
      return server.port as number;
    },
    async close(): Promise<void> {
      clearInterval(sweeper);
      for (const connection of live.values()) connection.close();
      live.clear();
      await server?.stop(true);
    },
  };
}
