// Sessions and the stream socket (AGENTS.md 13.1, 13.2). A room device is a session too, of no person; a phone in its meeting captures nothing
// and gets its seat's words from it (room.ts). Live state coordinates across gateway tasks via Valkey (cluster.ts).
// Audio goes from the socket to the recogniser (source.ts) and is never kept, logged or written anywhere.
import {
  type AudioSource,
  type Card,
  type ClientInfo,
  type ClientMessage,
  decodeFrame,
  encodeFrame,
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
import type { AsrAdapter } from "../asr/types.ts";
import type { Identity } from "../auth.ts";
import { DEFAULT_SETTINGS, type DecisionSettings } from "../intelligence/index.ts";
import type { PragmaticEntry } from "../intelligence/pragmatics.ts";
import type { ContextPack, GlossaryTerm } from "../intelligence/types.ts";
import { errorCode, type Log } from "../log.ts";
import { withOnIgnis } from "../memory/pack.ts";
import type { PackStore } from "../memory/packstore.ts";
import { FakeModel } from "../models/fake.ts";
import type { ModelPort } from "../models/types.ts";
import type { CompanyRepository, DeviceRepository, Scope } from "../storage/index.ts";
import type { AskedWordAudio } from "../tts/cache.ts";
import type { Voice } from "../voice/index.ts";
import type { Job, Notification } from "../workers/queue.ts";
import { keepsText } from "./client.ts";
import {
  attachRoomHost,
  type GatewayCluster,
  type JoinedRoom,
  type RemoteRoom,
  type RoomRef,
  type SharedSession,
} from "./cluster.ts";
import { devLanguage } from "./devlanguage.ts";
import { Enrolment } from "./enrol.ts";
import { createFastLog, type FastLog } from "./fastlog.ts";
import { endedAt, FastPath, type Heard } from "./fastpath.ts";
import { newId } from "./ids.ts";
import { type Listened, ListenerMeter, newListened } from "./listener.ts";
import { loud, type Meetings, type Membership } from "./meetings.ts";
import { languagePair, type Person, roomPack, sessionPack } from "./participants.ts";
import type { Plan, Planner, Prefetch } from "./planner.ts";
import { SessionRecord, type SlowPathDeps } from "./record.ts";
import { RoomMeeting } from "./room.ts";
import { RoomVoice } from "./roomvoice.ts";
import { Source } from "./source.ts";
import { SpokenWords } from "./spoken.ts";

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
/** Renew active cluster routing records well before the 1-hour cluster TTL expires. */
export const SESSION_RENEW_MS = 15 * 60_000;
export const SHUTDOWN_DRAIN_TIMEOUT_MS = 5000;

/** AGENTS.md 14: IGNIS_SESSION_MAX_MINUTES and IGNIS_SILENCE_PAUSE_MINUTES. */
export interface SessionLimits {
  maxMs: number;
  silencePauseMs: number;
}

export const DEFAULT_LIMITS: SessionLimits = { maxMs: 180 * 60_000, silencePauseMs: 10 * 60_000 };

/** What a connection needs of its socket. */
export interface Socket {
  readonly readyState: number;
  /** Text is an event, binary an audio frame down (13.1). */
  send(data: string | Uint8Array): unknown;
  close(code?: number, reason?: string): void;
}

interface Capture {
  mode: SessionMode;
  profile: Profile;
  sources: Map<AudioSource, Source>;
  /** False until every decoder and recogniser is open. */
  ready: boolean;
  /** Null in practice, which has no hints (7.5). */
  fast: FastPath | null;
  /** Asked words said aloud (7.8); null without speech synthesis. */
  spoken: SpokenWords | null;
  /** The pack in force; the fast path holds the same. */
  pack: ContextPack;
  /** The pack of this session alone, before a room's people are added. */
  base: ContextPack;
  /** Takes this phone out of its room's meeting. */
  leaveRoom: (() => void) | null;
  /** What the planner made; null in practice, without storage or when it failed. */
  plan: Plan | null;
  /** The meeting's group (9.4); null when the calendar gave no meeting. */
  member: Membership | null;
  /** Listener help's time; null while it is off (F4, D-042). */
  listener: ListenerMeter | null;
  /** True once monthly listener-help allowance is exhausted and system ASR is shut down. */
  systemCapped: boolean;
}

/** Context packs and grouping (9.1, 9.4). */
export interface MeetingOptions {
  meetings: Meetings;
  planner: Planner;
  packs?: PackStore | undefined;
}

export interface Session {
  readonly id: string;
  readonly companyId: string;
  readonly userId: string;
  /** The account as of the last request that read it. */
  person: Person;
  stoppedAt: number | null;
  /** Since when it has had no socket; null while one is attached. */
  unconnectedSince: number | null;
  connection: Connection | null;
  /** The first session.start, from which the session's length is counted. */
  startedAt: number | null;
  /** Highest frame sequence taken per source. It outlives a socket: a client resumes its count. */
  readonly sequences: Map<AudioSource, number>;
  /** Ids of the cards shown, so that card.feedback logs no id a client made up. */
  readonly shown: Set<string>;
  /** What listener help gave this person: once per expression per session (7.6). */
  readonly listened: Listened;
  /** Calendar events read ahead of session.start. */
  prefetch: Prefetch | null;
  /** A voice enrolment (D-055): it takes `voice_enrol` and nothing else. */
  readonly enrol: boolean;
  /** A room device's own session, which has no person: `userId` is the device's id. */
  readonly device: boolean;
  /** The room meeting this device holds, or this phone joined. */
  readonly room: JoinedRoom | null;
  /** The local authoritative RoomMeeting when this session is the device host. */
  readonly localRoom: RoomMeeting | null;
  /** The row of the meeting this session joined. */
  meetingId: string | null;
  /** What is kept for the slow path; null without one. */
  readonly record: SessionRecord | null;
  /** Last wall/session clock timestamp when cluster routing metadata was written. */
  lastSyncedAt: number;
}

/** Counts only, across all sessions. */
export interface FrameCounters {
  accepted: number;
  rejected: number;
}

interface Context {
  asr: AsrAdapter;
  /** For system audio, where speakers are told apart. */
  systemAsr: AsrAdapter;
  limits: SessionLimits;
  log: Log;
  frames: FrameCounters;
  now: () => number;
  cards: CardOptions;
  speech: AskedWordAudio | undefined;
  /** Where listener-help time is counted; without storage there is no listener help. */
  usage: ((scope: Scope) => Pick<CompanyRepository, "addListenerTime">) | undefined;
  grouping: MeetingOptions | undefined;
  /** The session is over: its record is handed on and, with its last session, its meeting. */
  ended(session: Session, reason: string): void;
  /** To that person's phone in this room meeting, if it has a socket. */
  seatState(room: JoinedRoom, user_id: string): void;
  syncSession?(session: Session): void;
  trackMeeting?(session: Session, meetingId: string): void;
  startDeviceRoom?(session: Session, room: RoomMeeting): Promise<void>;
  notifyInterpreting?(room: RoomMeeting, active: boolean): void;
  /** Absent unless IGNIS_VOICEPRINTS is on. */
  voice: Voice | undefined;
  /** To the slow path; absent without one. */
  publish: ((job: Job) => void) | undefined;
  /**
   * Whether this session is the one that keeps a recognised person's sentences of the meeting:
   * not when they are transcribed on their own, and only one session of those that hear them.
   */
  keeps(session: Session, meeting_id: string, user_id: string): boolean;
}

/** The recogniser told no second voice apart within the sentence. */
const oneVoice = ({ words }: Heard) =>
  new Set(words.flatMap((w) => (w.speaker === undefined ? [] : [w.speaker]))).size <= 1;

/** What the fast path needs. Its deadlines are on the wall clock, not on `now`. */
export interface CardOptions {
  model: ModelPort;
  settings: DecisionSettings;
  log: FastLog;
  /** Gate entries of a session without a compiled pack. */
  terms?: readonly GlossaryTerm[];
  /** The approved pragmatics catalogue (F5). */
  pragmatics?: readonly PragmaticEntry[];
}

const defaultCards = (): CardOptions => ({
  model: new FakeModel(),
  settings: DEFAULT_SETTINGS,
  log: createFastLog(),
});

/** What neither a desktop meeting nor practice serves: refused on their sockets. */
export const notServedYet = (message: ClientMessage): boolean =>
  message.type === "seat.claim" ||
  (message.type === "session.start" &&
    (message.mode === "voice_enrol" || message.sources.includes("room")));

function expired(session: Session, now: number): boolean {
  const { stoppedAt, unconnectedSince } = session;
  if (stoppedAt !== null) return now - stoppedAt >= STOPPED_SESSION_TTL_MS;
  return unconnectedSince !== null && now - unconnectedSince >= UNCONNECTED_SESSION_TTL_MS;
}

function isSystemCapped(plan: Plan | null): boolean {
  return (
    plan?.listener.enabled === true &&
    plan.listener.leftSeconds !== null &&
    plan.listener.leftSeconds <= 0
  );
}

/** One socket. `seq` increases by one per socket (13.1). */
export class Connection {
  private seq = 0;
  /** Of the audio frames down, per socket. */
  private down = 0;
  private capture: Capture | null = null;
  private enrolment: Enrolment | null = null;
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

  /** The room device: how many phones wait for its button (D-067). */
  knock(): void {
    const { localRoom: room, device } = this.session;
    if (!room || !device || !this.capture?.ready) return;
    this.emit({ type: "join.requested", payload: { count: room.door.count } });
  }

  /** The socket is gone, whoever closed it. Only the numeric close code is logged. */
  closed(code: number): void {
    this.discardEnrolment();
    this.endCapture();
    if (this.session.connection === this) {
      this.session.connection = null;
      this.session.unconnectedSince = this.context.now();
      this.context.syncSession?.(this.session);
    }
    this.context.log("socket_closed", { session_id: this.session.id, code: String(code) });
  }

  /** 13.2: whether this person's seat is bound. Only ever on their own socket. */
  seat(): void {
    const { room, userId, device } = this.session;
    if (!room || device || !this.capture?.ready) return;
    const angle_deg = room.seats.angleOf(userId);
    this.emit({ type: "seat.state", payload: { bound: angle_deg !== null, angle_deg } });
  }

  get active(): boolean {
    return this.capture?.ready === true;
  }

  /** The fake recogniser stream of a declared source, for the dev "say" path. */
  fakeStream(source: AudioSource): FakeAsrStream | null {
    const stream = this.capture?.ready ? this.capture.sources.get(source)?.recogniser : null;
    return stream instanceof FakeAsrStream ? stream : null;
  }

  /** Time limits, checked on every sweep. */
  tick(): void {
    const { limits, now, log } = this.context;
    const { startedAt } = this.session;
    if (this.capture && startedAt !== null && now() - startedAt >= limits.maxMs) {
      log("session_max_length", { session_id: this.session.id });
      this.stop("max_length");
      return;
    }
    if (!this.capture?.ready) return;
    this.capture.listener?.flush();
    if (this.capture.listener && !this.capture.listener.left()) {
      this.capSystemAudio(this.capture);
    }
    for (const source of this.capture.sources.values()) source.pauseIfSilent(limits.silencePauseMs);
  }

  private capSystemAudio(capture: Capture): void {
    if (capture.systemCapped) return;
    capture.systemCapped = true;
    capture.sources.get("system")?.close();
    capture.sources.delete("system");
    capture.listener?.stop();
    capture.listener = null;
  }

  replace(): void {
    this.discardEnrolment();
    this.endCapture();
    this.socket.close(CLOSE_REPLACED, "replaced");
  }

  /** The session is being evicted. */
  expire(): void {
    this.discardEnrolment();
    this.endCapture();
    this.socket.close(CLOSE_EXPIRED, "expired");
  }

  /** An event of the slow path (13.2), for a socket of its user. */
  notify({ type, payload }: Notification): void {
    this.emit({ type, payload } as Pick<ServerEvent, "type" | "payload">);
  }

  /** Ends capture for good: a session.stop message or POST /sessions/{id}/stop. */
  stop(reason = "user"): void {
    this.session.stoppedAt ??= this.context.now();
    if (this.enrolment) {
      this.finishEnrolment(reason);
      return;
    }
    const capture = this.endCapture();
    this.context.ended(this.session, reason);
    if (capture) this.sendState("stopped", capture);
  }

  /** What was heard of an enrolment is thrown away and nothing of it is kept. */
  discardEnrolment(): void {
    this.enrolment?.discard();
    this.enrolment = null;
  }

  /** The person withdrew: discarded, and the client is told it is over. */
  cancelEnrolment(): void {
    if (!this.enrolment) return;
    this.discardEnrolment();
    this.sendEnrolment("stopped");
  }

  private async startEnrolment(): Promise<void> {
    const { id } = this.session;
    const enrolment = new Enrolment(() => {
      if (this.enrolment === enrolment) this.stop();
    });
    this.enrolment = enrolment;
    this.reported.clear();
    await enrolment.open();
    if (this.enrolment !== enrolment) return;
    this.context.log("enrolment_started", { session_id: id });
    this.sendEnrolment("active");
  }

  private finishEnrolment(reason: string): void {
    const audio = this.enrolment?.take() ?? null;
    this.enrolment = null;
    this.context.ended(this.session, reason);
    void this.enrol(audio);
  }

  private async enrol(audio: Uint8Array | null): Promise<void> {
    const { voice, log } = this.context;
    const { companyId: company_id, userId: user_id, id } = this.session;
    try {
      if (!audio) this.error("not_enough_speech", "too little speech: nothing was kept");
      else if (!(await voice?.enrol({ company_id, user_id }, audio)))
        this.error("consent_missing", "the consent was withdrawn: nothing was kept");
      else log("enrolment_kept", { session_id: id });
    } catch (error) {
      log("enrolment_failed", { session_id: id, code: errorCode(error) });
      this.error("internal", "internal error");
    } finally {
      audio?.fill(0);
    }
    this.sendEnrolment("stopped");
  }

  private sendEnrolment(status: SessionStatus): void {
    const mode = "voice_enrol" as const;
    const payload = { status, mode, profile: "team" as const, meeting_id: null, participants: [] };
    this.emit({ type: "session.state", payload });
  }

  private endCapture(): Capture | null {
    this.reported.clear();
    const capture = this.capture;
    this.capture = null;
    // Clears the cards on screen, then forgets what was said.
    capture?.fast?.close();
    capture?.spoken?.interrupt();
    for (const source of capture?.sources.values() ?? []) source.close();
    capture?.listener?.stop();
    capture?.member?.leave();
    capture?.leaveRoom?.();
    const { localRoom: room, device } = this.session;
    if (capture && device && room) {
      room.recognise = null;
      room.seats.quiet();
      room.voice?.close();
      room.voice = null;
    }
    if (capture?.plan) this.forgetPack();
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
    const { enrolment } = this;
    const capture = this.capture;
    let frame: ReturnType<typeof decodeFrame> | undefined;
    try {
      frame = decodeFrame(data);
    } catch {
      // Counted and reported below.
    }
    let name: AudioSource | undefined;
    if (frame?.source === FRAME_SOURCE.mic) name = "mic";
    else if (frame?.source === FRAME_SOURCE.system) name = "system";
    else if (frame?.source === FRAME_SOURCE.room) name = "room";
    if (frame && name === "system") {
      if (capture?.listener && !capture.listener.left()) {
        this.capSystemAudio(capture);
      }
      if (capture?.systemCapped) {
        const last = this.session.sequences.get(name);
        if (last === undefined || frame.sequence > last) {
          this.session.sequences.set(name, frame.sequence);
        }
        return;
      }
    }
    const source =
      enrolment && name === "mic"
        ? { frame: enrolment.frame.bind(enrolment) }
        : name && capture?.sources.get(name);
    if (frame && name && source) {
      const last = this.session.sequences.get(name);
      // A duplicate or an older frame is dropped.
      if (last !== undefined && frame.sequence <= last) {
        this.context.frames.rejected++;
        return;
      }
      this.session.sequences.set(name, frame.sequence);
      this.context.frames.accepted++;
      source.frame(frame.sequence, frame.packet);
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
    if (!validateClientMessage(data) || !this.served(data as ClientMessage))
      return this.error("invalid_message", "not a client message of the contract");
    if (data.type === "session.stop") {
      this.context.log("session_stopped", { session_id: this.session.id });
      return this.stop();
    }
    if (this.session.enrol && data.type === "session.start") {
      if (this.session.stoppedAt !== null)
        return this.error("session_stopped", "the session was stopped");
      if (this.enrolment) return this.error("already_started", "the session is already active");
      return this.startEnrolment();
    }
    if (data.type === "vad") {
      if (data.source === "system" && this.capture?.systemCapped) return;
      if (data.speaking) this.capture?.sources.get(data.source)?.speech();
      return;
    }
    if (data.type === "card.feedback") return this.feedback(data.intervention_id, data.verdict);
    if (data.type === "interrupt") {
      if (this.session.device) return this.session.localRoom?.voice?.interrupt();
      return this.capture?.spoken?.interrupt();
    }
    if (data.type === "seat.claim") return this.claim();
    if (data.type === "join.accept") {
      if (this.capture?.ready) this.session.localRoom?.door.accept();
      return;
    }
    if (data.type === "doa") {
      // The room device's only; anyone else's is ignored.
      if (this.session.device && this.capture)
        this.session.localRoom?.seats.hear(data.angle_deg, data.energy, performance.now());
      return;
    }
    if (data.type !== "session.start") return;
    const hint = data.meeting_hint.calendar_event_id;
    if (this.session.stoppedAt !== null)
      return this.error("session_stopped", "the session was stopped");
    if (this.capture) return this.error("already_started", "the session is already active");
    const { localRoom, room, device } = this.session;
    if (device && localRoom) return this.startDevice(localRoom);
    // The room's profile, not the client's (6.2).
    const profile = room?.profile ?? data.profile;
    await this.start(data.mode, profile, new Set(data.sources), data.client, hint);
  }

  /**
   * Which messages of the contract this socket serves: the room source is a room device's alone,
   * a joined phone captures nothing and only it claims a seat. voice_enrol is an enrolment
   * session's alone, and such a session serves nothing else.
   */
  private served(message: ClientMessage): boolean {
    const { room, device, enrol } = this.session;
    if (enrol) {
      if (message.type === "session.stop" || message.type === "vad") return true;
      if (message.type !== "session.start") return false;
      const { mode, sources } = message;
      return mode === "voice_enrol" && sources.length === 1 && sources[0] === "mic";
    }
    if (message.type === "seat.claim") return !device && room !== null;
    if (message.type === "join.accept") return device;
    if (message.type !== "session.start") return true;
    const { mode, sources } = message;
    if (device) return mode === "meeting" && sources.length === 1 && sources[0] === "room";
    if (room) return mode === "meeting" && sources.length === 0;
    return mode !== "voice_enrol" && !sources.includes("room");
  }

  private async claim(): Promise<void> {
    const { room, userId, id } = this.session;
    if (!room || !this.capture?.ready) {
      this.error("not_active", "start the session first");
      return;
    }
    const { bound, released } = await room.seats.claim(userId, performance.now(), id);
    this.context.log(bound ? "seat_bound" : "seat_unbound", { session_id: id });
    this.seat();
    if (released) this.context.seatState(room, released);
  }

  /** The room device: one source, no fast path, no record, and nothing it hears goes back. */
  private async startDevice(room: RoomMeeting): Promise<void> {
    const { systemAsr, log, now } = this.context;
    const { companyId, id, userId, person } = this.session;
    const empty: ContextPack = { ...sessionPack(companyId, id, person, []), participants: [] };
    const sources = new Map<AudioSource, Source>();
    const capture: Capture = {
      mode: "meeting",
      profile: room.profile,
      sources,
      ready: false,
      fast: null,
      spoken: null,
      pack: empty,
      base: empty,
      plan: null,
      member: null,
      listener: null,
      leaveRoom: null,
      systemCapped: false,
    };
    let unavailable = false;
    const source = new Source({
      sessionId: id,
      userId,
      source: "room",
      // Speakers told apart, so that two voices in one sentence are nobody's.
      asr: systemAsr,
      log,
      now,
      keep: this.context.voice !== undefined,
      // Never to this socket: a room shows no private line (6.2).
      line: () => {},
      heard: (heard) => {
        if (this.capture === capture) room.heard(heard);
      },
      unavailable: () => {
        if (this.capture !== capture || unavailable) return;
        unavailable = true;
        this.error("asr_unavailable", "speech recognition is not available");
      },
    });
    sources.set("room", source);
    // Interpreter mode is off at every start (7.9).
    const voice = new RoomVoice({
      sessionId: id,
      profile: room.profile,
      interpreterAllowed: room.interpreterAllowed,
      pack: roomPack(companyId, id),
      participantNames: () => room.participants().map((p) => p.display_name),
      model: this.context.cards.model,
      speech: this.context.speech,
      emit: (event) => this.emit(event),
      onInterpreting: (active) => this.context.notifyInterpreting?.(room, active),
      toRequester: (user_id, payload) => room.translation(user_id, payload),
      frame: (packet) => this.sendAudio(packet),
      // After the sentence has been dealt with: stopping takes the room apart.
      stopRoom: () =>
        queueMicrotask(() => {
          if (this.capture !== capture) return;
          log("session_stopped", { session_id: id });
          this.stop("spoken");
        }),
      log,
    });
    room.voice = voice;
    if (this.context.voice) room.recognise = (heard) => this.recogniseRoom(room, heard);
    this.capture = capture;
    this.reported.clear();
    try {
      await source.open();
    } catch (error) {
      if (this.capture !== capture) return;
      this.endCapture();
      log("asr_open_failed", { session_id: id, code: errorCode(error) });
      return this.error("asr_unavailable", "speech recognition is not available");
    }
    if (this.capture !== capture) return;
    capture.ready = true;
    room.started = true;
    await this.context.startDeviceRoom?.(this.session, room);
    if (this.capture !== capture) return;
    this.session.startedAt ??= now();
    log("session_started", { session_id: id, count: 1 });
    this.sendState("active", capture);
    // Phones that asked while the device was away.
    if (room.door.count) this.knock();
    if (room.greetingOn && !room.greeted) {
      room.greeted = true;
      voice.greet();
    }
    source.flush();
  }

  /** Logged as an id and a verdict only (16.4); storage comes in M4. */
  private feedback(id: string, verdict: "helpful" | "wrong" | "dismissed"): void {
    const known = this.session.shown.has(id);
    this.context.cards.log("card_feedback", {
      session_id: this.session.id,
      ...(known ? { intervention_id: id, verdict } : { outcome: "unknown_intervention" }),
    });
  }

  // The capture exists from here, so audio that follows session.start is taken at once and
  // waits; a stop before everything is open discards it.
  private async start(
    mode: SessionMode,
    profile: Profile,
    names: Set<AudioSource>,
    client: ClientInfo,
    hint: string | null,
  ): Promise<void> {
    const { asr, systemAsr, log, now } = this.context;
    const sources = new Map<AudioSource, Source>();
    const { cards } = this.context;
    const { companyId, id, userId, shown, person } = this.session;
    // Before anything is heard.
    this.session.record?.client(client);
    const planner = mode === "meeting" ? this.context.grouping?.planner : undefined;
    // Beside the capture: audio that arrives meanwhile waits in its source.
    const planned: Promise<Plan | null> = planner
      ? planner.plan({
          company_id: companyId,
          user_id: userId,
          session_id: id,
          person,
          profile,
          hint,
          prefetch: this.session.prefetch,
          meeting_id: this.session.meetingId,
        })
      : Promise.resolve(null);
    const keyterms = planned.then((plan) => plan?.keyterms ?? ["Ignis"]);
    const pack = sessionPack(companyId, id, person, this.context.cards.terms);
    // A boardroom says nothing aloud (6.2); everywhere else the audio is sent (D-033).
    // A phone in a room says nothing: its answers are private cards.
    const quiet = this.session.room || (client.kind === "room" && profile === "boardroom");
    const aloud = mode === "meeting" && !quiet;
    const spoken = aloud && this.context.speech ? this.spokenWords(this.context.speech) : null;
    const fast =
      mode === "practice"
        ? null
        : new FastPath({
            ...cards,
            sessionId: id,
            userId,
            profile,
            pack,
            emit: (event) => {
              this.emit(event);
              // After the card: nothing of it waits for the audio.
              if (event.type !== "card.shown") return;
              const { kind, expression, language } = event.payload as Card;
              if (kind !== "asked_answer" || !expression) return;
              spoken?.say(expression, language);
              // 7.8: in a room it is the device that says it, in the Team profile only.
              this.session.room?.voice?.askedWord(expression, language);
            },
            interpreting: () => this.session.room?.voice?.on === true,
            shown,
            listened: this.session.listened,
            recorded: (intervention) => this.session.record?.intervention(intervention),
          });
    const capture: Capture = {
      mode,
      profile,
      sources,
      ready: false,
      fast,
      spoken,
      pack,
      base: pack,
      plan: null,
      member: null,
      listener: null,
      leaveRoom: null,
      systemCapped: false,
    };
    let unavailable = false;
    // Only call audio of a desktop is matched (D-056): the microphone is its owner (8.5).
    // Nor anything of a client whose text is not kept (D-085).
    const matched =
      this.context.voice !== undefined &&
      mode === "meeting" &&
      !this.session.room &&
      keepsText(client);
    // The mic first: what waited is handed on in this order, and it covers the system audio.
    const pair = languagePair(person.native_language, person.learning_language);
    for (const name of [...names].sort()) {
      const source = new Source({
        ...(planner ? { keyterms } : {}),
        audio: (pcm, receivedAt) => {
          if (name === "system") return capture.member?.covered(receivedAt) === true;
          if (name === "mic" && pcm.some(loud)) capture.member?.speaking(receivedAt);
          return false;
        },
        sessionId: this.session.id,
        userId: this.session.userId,
        source: name,
        languagePair: pair,
        asr: name === "system" ? systemAsr : asr,
        log,
        now,
        keep: matched && name === "system",
        // transcript.line goes to the session owner's socket only (13.2, D-010).
        line: (payload) => {
          if (this.capture === capture) this.emit({ type: "transcript.line", payload });
        },
        heard: (heard) => {
          if (this.capture !== capture) return;
          // First, so that a card of this sentence finds it.
          this.session.record?.heard(heard);
          if (name === "system") this.session.record?.otherSpoke(heard);
          const helped = capture.fast?.hear(heard) === true;
          // Beside the fast path, which waits for nothing of it.
          if (matched && name === "system" && heard.line.final)
            void this.recogniseCall(capture, heard);
          if (name === "mic" && heard.line.final)
            capture.member?.said(helped ? { ...heard, helped } : heard);
        },
        unavailable: () => {
          if (this.capture !== capture || unavailable) return;
          unavailable = true;
          this.error("asr_unavailable", "speech recognition is not available");
        },
      });
      sources.set(name, source);
    }
    this.capture = capture;
    this.reported.clear();
    try {
      await Promise.all(
        [...sources.entries()].map(async ([name, source]) => {
          if (name === "system") {
            const plan = await planned;
            if (this.capture !== capture) return;
            capture.plan = plan;
            if (isSystemCapped(plan)) {
              this.capSystemAudio(capture);
              return;
            }
          }
          await source.open();
        }),
      );
      if (planner && !capture.plan) capture.plan = await planned;
    } catch (error) {
      if (this.capture !== capture) return;
      this.endCapture();
      log("asr_open_failed", { session_id: this.session.id, code: errorCode(error) });
      return this.error("asr_unavailable", "speech recognition is not available");
    }
    if (this.capture !== capture) return;
    capture.ready = true;
    this.session.record?.begin(mode);
    await this.join(capture);
    if (this.capture !== capture) return;
    this.session.startedAt ??= now();
    log("session_started", { session_id: this.session.id, count: sources.size });
    this.sendState("active", capture);
    // A phone that comes back is told it still holds its seat.
    if (this.session.room?.seats.angleOf(userId) != null) this.seat();
    for (const source of sources.values()) source.flush();
  }

  /** The pack takes effect, the session its row and, with a meeting, its group. */
  private async join(capture: Capture): Promise<void> {
    const { plan } = capture;
    const { room } = this.session;
    capture.base = plan?.pack ?? capture.base;
    if (!plan) {
      this.session.record?.joined(this.session.meetingId, []);
      if (room) await this.joinRoom(capture, room);
      return;
    }
    const { companyId, userId, person } = this.session;
    const { meeting } = plan;
    this.session.meetingId = meeting?.meeting_id ?? this.session.meetingId;
    if (this.session.meetingId) {
      this.context.trackMeeting?.(this.session, this.session.meetingId);
      this.context.syncSession?.(this.session);
    }
    this.session.record?.joined(this.session.meetingId, plan.terms);
    // Its calendar gave the invitees (D-060); it groups with no desktop (9.4).
    if (room) {
      await this.joinRoom(capture, room);
      return;
    }
    if (meeting) {
      capture.member =
        (await this.context.grouping?.meetings.join({
          company_id: companyId,
          key: meeting.key,
          meeting_id: this.session.meetingId,
          user_id: userId,
          email: person.email?.toLowerCase() ?? "",
          invitees: meeting.invitees,
          changed: () => {
            if (this.capture !== capture) return;
            this.repack(capture);
            this.sendState("active", capture);
          },
          colleague: (heard) => {
            if (this.capture === capture) this.colleague(capture, heard);
          },
        })) ?? null;
    }
    this.repack(capture);
    this.listenerHelp(capture, plan);
  }

  /** A phone in a room: its seat's words come from the room device, not from a source here. */
  private async joinRoom(capture: Capture, room: JoinedRoom): Promise<void> {
    const { userId, person, id } = this.session;
    const { display_name, native_language, learning_language } = person;
    const current = () => this.capture === capture;
    capture.leaveRoom = await room.listen({
      participant: {
        user_id: userId,
        display_name,
        native_language,
        learning_language,
        on_ignis: true,
      },
      session_id: id,
      invitees: capture.plan?.meeting?.invitees ?? new Set(),
      places: capture.plan?.meeting?.places ?? [],
      own: (heard) => {
        if (!current()) return;
        // 13.2: the speaker's own socket only.
        this.emit({ type: "transcript.line", payload: heard.line });
        try {
          this.session.record?.heard(heard);
          if (!heard.command) capture.fast?.hear(heard);
        } catch (error) {
          // A fault here must not reach the room's capture.
          this.context.log("fastpath_failed", { session_id: id, code: errorCode(error) });
        }
      },
      context: (heard) => {
        if (current() && !heard.command) this.colleague(capture, heard);
      },
      translation: (payload) => {
        if (current()) this.emit({ type: "translation", payload });
      },
      changed: () => {
        if (!current()) return;
        this.repack(capture);
        this.sendState("active", capture);
      },
    });
    this.repack(capture);
  }

  /** Listener help is for other people's speech: only with call audio, and when switched on. */
  private listenerHelp(capture: Capture, plan: Plan): void {
    const { fast } = capture;
    const { usage, now, log } = this.context;
    if (!plan.listener.enabled || !fast || !usage || !capture.sources.has("system")) return;
    const { companyId, userId, id } = this.session;
    const repo = usage({ company_id: companyId, user_id: userId });
    // Without a calendar meeting the time is kept under the session's own id (D-042).
    const meeting_id = this.session.meetingId ?? id;
    const meter = new ListenerMeter({
      leftSeconds: plan.listener.leftSeconds,
      sharedBy: capture.member?.users().size ?? 1,
      now,
      // The meter has already split it.
      save: (seconds) => {
        repo
          .addListenerTime({ meeting_id, seconds, sharedBy: 1 })
          .catch((error) => log("listener_unrecorded", { session_id: id, code: errorCode(error) }));
      },
    });
    capture.listener = meter;
    fast.listen(() => meter.left());
  }

  private repack(capture: Capture): void {
    const { room, userId, companyId, id } = this.session;
    if (room) {
      const joined = new Map(room.participants().map((p) => [p.user_id, p]));
      const known = capture.base.participants;
      const participants = [
        ...known.map((p) => ({ ...p, on_ignis: p.user_id === userId || joined.has(p.user_id) })),
        ...[...joined.values()].filter((p) => !known.some((k) => k.user_id === p.user_id)),
      ];
      capture.pack = { ...capture.base, participants };
    } else {
      if (!capture.plan) return;
      const on = capture.member?.users() ?? new Set([userId]);
      capture.listener?.share(on.size);
      capture.pack = withOnIgnis(capture.plan.pack, on);
    }
    capture.fast?.repack(capture.pack);
    if (!capture.plan) return;
    const saved = { ...capture.plan, pack: capture.pack };
    const { keyterms, cards, pack } = saved;
    this.context.grouping?.packs
      ?.save(companyId, id, { pack, keyterms, cards })
      .catch((error) => this.unsaved(error));
  }

  private forgetPack(): void {
    const { companyId, id } = this.session;
    this.context.grouping?.packs?.remove(companyId, id).catch((error) => this.unsaved(error));
  }

  private unsaved(error: unknown): void {
    this.context.log("pack_unsaved", { session_id: this.session.id, code: errorCode(error) });
  }

  /**
   * A colleague's sentence, heard on their own mic instead of this person's system audio: other
   * people's speech to the fast path and the record, and never a line of this panel (D-038).
   */
  private colleague(capture: Capture, heard: Heard): void {
    const theirs: Heard = {
      ...heard,
      source: "system",
      line: { ...heard.line, speaker: { user_id: null, label: "Colleague" } },
    };
    try {
      this.session.record?.heard(theirs);
      capture.fast?.hear(theirs);
    } catch (error) {
      // A fault here must not reach the colleague's capture.
      this.context.log("fastpath_failed", {
        session_id: this.session.id,
        code: errorCode(error),
      });
    }
  }

  /**
   * A sentence of the call (D-056): when it is a consenting invitee's voice, it is kept for that
   * person and for nobody else. No card, no word, nothing on this socket.
   */
  private async recogniseCall(capture: Capture, heard: Heard): Promise<void> {
    const { voice, log } = this.context;
    const { companyId: company_id, userId, person, id } = this.session;
    const meeting = capture.plan?.meeting;
    const audio = oneVoice(heard) ? heard.audio?.() : null;
    if (!voice || !meeting?.meeting_id || !audio) return;
    const own = person.email?.toLowerCase();
    const emails = [...meeting.invitees].filter((email) => email.toLowerCase() !== own);
    try {
      const scope = { company_id, user_id: userId };
      const found = await voice.recognise(scope, { user_ids: [], emails }, audio);
      if (!found || found === userId) return;
      if (!this.context.keeps(this.session, meeting.meeting_id, found)) return;
      if (!(await this.mark(scope, found, heard, id))) return;
      this.keepFor(found, heard, "system", meeting.meeting_id);
    } catch (error) {
      log("voice_failed", { session_id: id, code: errorCode(error) });
    } finally {
      audio.fill(0);
    }
  }

  /**
   * A sentence of the room that no seat gave to anybody: matched among the joined and the invited.
   * A recognised person without a phone here has it kept; one with a phone gets it there.
   */
  private async recogniseRoom(room: RoomMeeting, heard: Heard): Promise<string | null> {
    const { voice, log } = this.context;
    const { companyId: company_id, id } = this.session;
    const audio = oneVoice(heard) ? heard.audio?.() : null;
    if (!audio) return null;
    try {
      const joined = room.participants().map((p) => p.user_id);
      // Nobody joined: nobody's calendar says who was invited (D-060).
      const [first] = joined;
      if (!voice || !first) return null;
      const among = { user_ids: joined, emails: [...room.invitees()] };
      const scope = { company_id, user_id: first };
      const found = await voice.recognise(scope, among, audio);
      if (!found) return null;
      // Before anything comes of it: the sentence must be findable again (D-065).
      if (!(await this.mark(scope, found, heard, room.sessionOf(found) ?? id))) return null;
      if (!room.ended && !room.participants().some((p) => p.user_id === found))
        this.keepFor(found, heard, "room", room.meetingId);
      return found;
    } catch (error) {
      log("voice_failed", { session_id: id, code: errorCode(error) });
      return null;
    } finally {
      audio.fill(0);
    }
  }

  private async mark(
    scope: { company_id: string; user_id: string },
    user_id: string,
    heard: Heard,
    session_id: string,
  ): Promise<boolean> {
    const { segment_id } = heard.line;
    const line = { user_id, segment_id, session_id, ended_at: endedAt(heard) };
    return (await this.context.voice?.mark(scope, line)) === true;
  }

  /** Hands a recognised person's sentence on to be stored as theirs (D-015, D-056). */
  private keepFor(
    user_id: string,
    heard: Heard,
    source: "system" | "room",
    meeting_id: string,
  ): void {
    const { companyId: company_id, id: session_id } = this.session;
    const { line, words } = heard;
    const ended_at = endedAt(heard);
    const first = words[0];
    const last = words.at(-1);
    this.context.publish?.({
      scope: { company_id, user_id },
      session_id,
      type: "sentence",
      sentence: {
        segment_id: line.segment_id,
        source,
        user_id,
        text: line.text,
        language: line.language,
        ended_at,
        started_at: ended_at - (first && last ? Math.max(0, last.endMs - first.startMs) : 0),
        asr_confidence: words.length
          ? words.reduce((sum, word) => sum + word.confidence, 0) / words.length
          : null,
        meeting_id,
        mode: "meeting",
        recognised: true,
        ...(heard.unrecognised ? { unrecognised_command: true } : {}),
      },
    });
    this.context.log("voice_matched", { session_id, count: 1 });
  }

  private sendAudio(packet: Uint8Array): void {
    if (this.socket.readyState === SOCKET_OPEN)
      this.socket.send(encodeFrame(FRAME_SOURCE.down, this.down++, packet));
  }

  private spokenWords(audio: AskedWordAudio): SpokenWords {
    return new SpokenWords({
      audio,
      emit: (event) => this.emit(event),
      frame: (packet) => this.sendAudio(packet),
      failed: (code) => this.context.log("speech_failed", { session_id: this.session.id, code }),
    });
  }

  private sendState(status: SessionStatus, capture: Capture): void {
    this.emit({
      type: "session.state",
      payload: {
        status,
        mode: capture.mode,
        profile: capture.profile,
        meeting_id: this.session.room?.meetingId ?? capture.plan?.meeting?.meeting_id ?? null,
        participants: capture.pack.participants.map(({ user_id, display_name, on_ignis }) => ({
          user_id,
          display_name,
          on_ignis,
        })),
      },
    });
  }
}

export class Sessions {
  private readonly all = new Map<string, Session>();
  /** Which session keeps a recognised person's lines, by company, meeting and person. */
  private readonly keepers = new Map<string, Session>();
  readonly frames: FrameCounters = { accepted: 0, rejected: 0 };
  private readonly context: Context;
  private readonly slow: SlowPathDeps | undefined;
  /** The device session of each room's current meeting, by company and room. */
  private readonly rooms = new Map<string, Session>();
  private readonly devices: DeviceRepository | undefined;
  private readonly cluster: GatewayCluster | undefined;
  private readonly roomHostUnsubs = new Map<string, () => Promise<void>>();
  private readonly remoteRooms = new Map<string, RemoteRoom>();
  private ctrlUnsub: (() => void) | null = null;
  private readonly readyPromise: Promise<void>;
  private closing = false;

  constructor(
    asr: AsrAdapter,
    log: Log,
    now: () => number = Date.now,
    systemAsr: AsrAdapter = asr,
    limits: SessionLimits = DEFAULT_LIMITS,
    cards: CardOptions = defaultCards(),
    slow?: SlowPathDeps,
    speech?: AskedWordAudio,
    grouping?: MeetingOptions,
    voice?: Voice,
    cluster?: GatewayCluster,
  ) {
    this.slow = slow;
    this.devices = slow?.storage.devices;
    this.cluster = cluster;
    this.context = {
      asr,
      systemAsr,
      limits,
      log,
      frames: this.frames,
      now,
      cards,
      speech,
      usage: slow && ((scope) => slow.storage.forCompany(scope)),
      ended: (session, reason) => this.ended(session, reason),
      seatState: (room, user_id) => {
        for (const s of this.all.values())
          if (
            s.room &&
            s.room.companyId === room.companyId &&
            s.room.roomId === room.roomId &&
            !s.device &&
            s.userId === user_id
          ) {
            s.connection?.seat();
          }
      },
      syncSession: (session) => {
        this.syncSessionRecord(session);
      },
      trackMeeting: (session, meetingId) => {
        if (!this.cluster || session.device) return;
        void this.cluster
          .trackMeetingSession(session.companyId, meetingId, session.id)
          .catch(() => {});
      },
      startDeviceRoom: (session, room) => this.onDeviceRoomStarted(session, room),
      notifyInterpreting: (room, active) => {
        if (!this.cluster) return;
        void this.cluster
          .publishRoom(room.companyId, room.roomId, { t: "room.interpreting", active })
          .catch(() => {});
      },
      grouping,
      voice,
      publish:
        slow &&
        ((job) => {
          slow.queue
            .publish(job)
            .catch((error) =>
              log("queue_failed", { session_id: job.session_id, code: errorCode(error) }),
            );
        }),
      keeps: (session, meeting_id, user_id) => this.keeps(session, meeting_id, user_id),
    };

    if (cluster) {
      this.ctrlUnsub = cluster.onControl((msg) => this.handleControl(msg));
      this.readyPromise = cluster.ensureStarted().catch((error) => {
        log("cluster_failed", { code: errorCode(error) });
      });
    } else {
      this.readyPromise = Promise.resolve();
    }
  }

  ready(): Promise<void> {
    return this.readyPromise;
  }

  private roomRefOf(room: JoinedRoom): RoomRef {
    return {
      companyId: room.companyId,
      roomId: room.roomId,
      roomName: room.roomName,
      meetingId: room.meetingId,
      profile: room.profile,
      interpreterAllowed: room.interpreterAllowed,
      greetingOn: room.greetingOn,
    };
  }

  private toShared(session: Session, owner: string | null): SharedSession {
    return {
      id: session.id,
      companyId: session.companyId,
      userId: session.userId,
      person: session.person,
      enrol: session.enrol,
      device: session.device,
      room: session.room ? this.roomRefOf(session.room) : null,
      meetingId: session.meetingId,
      owner,
      stoppedAt: session.stoppedAt,
      unconnectedSince: session.unconnectedSince,
      createdAt: this.context.now(),
    };
  }

  private syncSessionRecord(session: Session): void {
    if (!this.cluster) return;
    session.lastSyncedAt = this.context.now();
    const owner = session.connection ? this.cluster.instanceId : null;
    void this.cluster.saveSession(this.toShared(session, owner)).catch(() => {});
  }

  private handleControl(msg: {
    t: string;
    session_id?: string;
    owner?: string;
    reason?: string;
    company_id?: string;
    user_id?: string;
    text?: string;
    source?: AudioSource;
    speaker_user_id?: string;
  }): void {
    if (msg.t === "session.claim" && msg.session_id && msg.owner !== this.cluster?.instanceId) {
      const s = this.all.get(msg.session_id);
      if (!s) return;
      const conn = s.connection;
      s.connection = null;
      conn?.replace();
      this.all.delete(s.id);
      if (s.device && s.localRoom) {
        const key = `${s.localRoom.companyId} ${s.localRoom.roomId}`;
        if (this.rooms.get(key) === s) this.rooms.delete(key);
        const unsub = this.roomHostUnsubs.get(key);
        if (unsub) {
          this.roomHostUnsubs.delete(key);
          void unsub().catch(() => {});
        }
      }
      return;
    }
    if (msg.t === "session.stop" && msg.session_id) {
      const s = this.all.get(msg.session_id);
      if (s && s.stoppedAt === null) this.localStop(s, msg.reason ?? "user");
      return;
    }
    if (msg.t === "revoke" && msg.company_id && msg.user_id) {
      this.localRevoke(msg.company_id, msg.user_id);
      return;
    }
    if (msg.t === "discard_enrol" && msg.company_id && msg.user_id) {
      this.localDiscardEnrolments(msg.company_id, msg.user_id);
      return;
    }
    if (
      msg.t === "dev.say" &&
      msg.session_id &&
      msg.text !== undefined &&
      msg.source &&
      msg.speaker_user_id !== undefined
    ) {
      const s = this.all.get(msg.session_id);
      if (!s || s.stoppedAt !== null) return;
      const stream = s.connection?.fakeStream(msg.source);
      if (stream && (msg.source !== "mic" || msg.speaker_user_id === s.userId)) {
        stream.inject(msg.text, devLanguage(msg.text));
      }
    }
  }

  private async onDeviceRoomStarted(session: Session, room: RoomMeeting): Promise<void> {
    if (!this.cluster) return;
    await this.readyPromise;
    const key = `${room.companyId} ${room.roomId}`;
    const prev = this.roomHostUnsubs.get(key);
    if (prev) await prev().catch(() => {});
    const unsub = await attachRoomHost(this.cluster, room, this.context.log);
    this.roomHostUnsubs.set(key, unsub);
    await this.cluster.saveRoom({
      owner: this.cluster.instanceId,
      deviceSessionId: session.id,
      room: this.roomRefOf(room),
      started: true,
      ended: false,
    });
    await this.cluster
      .publishRoom(room.companyId, room.roomId, {
        t: "room.started",
        deviceSessionId: session.id,
        interpreting: room.voice?.on === true,
      })
      .catch(() => {});
  }

  private getOrCreateRemoteRoom(ref: RoomRef): RemoteRoom {
    const key = `${ref.companyId} ${ref.roomId} ${ref.meetingId}`;
    let remote = this.remoteRooms.get(key);
    if (!remote && this.cluster) {
      remote = this.cluster.remoteRoom(ref, this.context.log);
      remote.onEnd = () => {
        for (const phone of this.all.values()) {
          if (phone.room === remote && !phone.device && phone.stoppedAt === null) {
            this.localStop(phone, "room_stopped");
          }
        }
        if (this.remoteRooms.get(key) === remote) this.remoteRooms.delete(key);
      };
      remote.onSeatUpdate = (userId) => {
        if (remote) this.context.seatState(remote, userId);
      };
      this.remoteRooms.set(key, remote);
    }
    if (!remote) throw new Error("remoteRoom called without cluster");
    return remote;
  }

  private keeps(session: Session, meetingId: string, userId: string): boolean {
    const { companyId } = session;
    for (const s of this.all.values())
      if (s.companyId === companyId && s.userId === userId && s.meetingId === meetingId)
        if (s.stoppedAt === null) return false;
    const key = `${companyId} ${meetingId} ${userId}`;
    const keeper = this.keepers.get(key);
    if (keeper && keeper !== session && keeper.stoppedAt === null) return false;
    this.keepers.set(key, session);
    return true;
  }

  /** A session that takes one voice enrolment (D-055). */
  async createEnrolment(identity: Identity, person: Person): Promise<Session | null> {
    return this.create(identity, person, null, true);
  }

  /** The person withdrew: what their open enrolments heard is thrown away. */
  discardEnrolments(companyId: string, userId: string): void {
    this.localDiscardEnrolments(companyId, userId);
    if (this.cluster) {
      void this.cluster
        .publishControl({ t: "discard_enrol", company_id: companyId, user_id: userId })
        .catch(() => {});
    }
  }

  private localDiscardEnrolments(companyId: string, userId: string): void {
    for (const session of this.all.values()) {
      if (!session.enrol || session.companyId !== companyId || session.userId !== userId) continue;
      session.connection?.cancelEnrolment();
      this.localStop(session, "user");
    }
  }

  /** Once or more for a session that is over. The meeting ends with its last open session. */
  private ended(session: Session, reason: string): void {
    session.stoppedAt ??= this.context.now();
    this.syncSessionRecord(session);
    if (session.device) {
      this.endRoom(session, reason);
      return;
    }
    this.leaveSeat(session);
    const written = session.record?.finish(reason);
    const { companyId, userId, meetingId, id } = session;
    if (!meetingId || !this.slow) return;
    // Always remove this session from the cluster's meeting set so stale entries never prevent the
    // final stop from closing the meeting row.
    const checkCluster = this.cluster
      ? this.cluster.untrackMeetingSession(companyId, meetingId, id).catch(() => 0)
      : Promise.resolve(0);
    const openLocally = [...this.all.values()].some(
      (s) => s.companyId === companyId && s.meetingId === meetingId && s.stoppedAt === null,
    );
    if (openLocally) {
      void checkCluster;
      return;
    }
    const repo = this.slow.storage.forCompany({ company_id: companyId, user_id: userId });
    void Promise.all([written ?? Promise.resolve(), checkCluster])
      .then(([, remaining]) => {
        if (remaining > 0) return;
        return repo.endMeeting(meetingId);
      })
      .catch((error) =>
        this.context.log("meeting_unrecorded", { session_id: id, code: errorCode(error) }),
      );
  }

  /** The person's last phone has left the room meeting: their seat is free. */
  private leaveSeat({ room, userId }: Session): void {
    if (!room) return;
    for (const s of this.all.values())
      if (s.room === room && s.userId === userId && s.stoppedAt === null) return;
    room.seats.release(userId);
  }

  /** The room stopped: its meeting ends, for every phone in it too. Once. */
  private endRoom(session: Session, reason: string): void {
    const room = session.localRoom;
    if (!room || room.ended) return;
    room.ended = true;
    room.door.close();
    const key = `${room.companyId} ${room.roomId}`;
    if (this.rooms.get(key) === session) this.rooms.delete(key);
    const hostUnsub = this.roomHostUnsubs.get(key);
    if (hostUnsub) {
      this.roomHostUnsubs.delete(key);
      void hostUnsub().catch(() => {});
    }
    for (const phone of this.all.values())
      if (phone.room === room && !phone.device && phone.stoppedAt === null)
        this.localStop(phone, "room_stopped");
    if (this.cluster) {
      void this.cluster
        .saveRoom({
          owner: this.cluster.instanceId,
          deviceSessionId: session.id,
          room: this.roomRefOf(room),
          started: room.started,
          ended: true,
        })
        .catch(() => {});
      void this.cluster
        .publishRoom(room.companyId, room.roomId, { t: "room.end", reason: "room_stopped" })
        .catch(() => {});
    }
    this.devices
      ?.endSession(room.companyId, session.id, reason)
      .catch((error) => this.unrecorded(session.id, error));
  }

  private unrecorded(session_id: string, error: unknown): void {
    this.context.log("meeting_unrecorded", { session_id, code: errorCode(error) });
  }

  /** The room's current meeting, once its device has started. */
  async roomMeeting(companyId: string, roomId: string): Promise<JoinedRoom | null> {
    const local = this.rooms.get(`${companyId} ${roomId}`)?.localRoom;
    if (local) return local.started && !local.ended ? local : null;
    if (!this.cluster) return null;
    await this.readyPromise;
    const record = await this.cluster.getRoom(companyId, roomId);
    if (!record?.started || record.ended) return null;
    return this.getOrCreateRemoteRoom(record.room);
  }

  /** A device's session and its new meeting. It ends the room's meeting before, if any. */
  async createRoom(device_id: string, id: string, room: RoomMeeting): Promise<Session> {
    await this.readyPromise;
    this.sweep();
    const key = `${room.companyId} ${room.roomId}`;
    const before = this.rooms.get(key);
    if (before) {
      const { connection } = before;
      await this.stop(before, "replaced");
      connection?.expire();
    } else if (this.cluster) {
      const prev = await this.cluster.getRoom(room.companyId, room.roomId);
      if (prev && prev.deviceSessionId !== id && !prev.ended) {
        const prevSess = await this.cluster.getSession(prev.deviceSessionId);
        if (prevSess && prevSess.stoppedAt === null) {
          prevSess.stoppedAt = this.context.now();
          await this.cluster.saveSession(prevSess);
        }
        await this.cluster.publishControl({
          t: "session.stop",
          session_id: prev.deviceSessionId,
          reason: "replaced",
        });
      }
    }
    const person: Person = {
      user_id: device_id,
      display_name: "Room",
      native_language: "en",
      learning_language: "en",
    };
    const session: Session = {
      ...this.blank(id, room.companyId, device_id, person),
      device: true,
      room,
      localRoom: room,
      meetingId: room.meetingId,
    };
    room.door.changed = () => session.connection?.knock();
    this.all.set(id, session);
    this.rooms.set(key, session);
    if (this.cluster) {
      await this.cluster.saveRoom({
        owner: this.cluster.instanceId,
        deviceSessionId: id,
        room: this.roomRefOf(room),
        started: false,
        ended: false,
      });
      await this.cluster.saveSession(this.toShared(session, null));
    }
    return session;
  }

  private blank(id: string, companyId: string, userId: string, person: Person): Session {
    return {
      id,
      companyId,
      userId,
      person,
      stoppedAt: null,
      unconnectedSince: this.context.now(),
      connection: null,
      startedAt: null,
      sequences: new Map(),
      shown: new Set(),
      listened: newListened(),
      prefetch: null,
      enrol: false,
      device: false,
      room: null,
      localRoom: null,
      meetingId: null,
      record: null,
      lastSyncedAt: this.context.now(),
    };
  }

  get size(): number {
    return this.all.size;
  }

  /**
   * Null when the user already holds as many live sessions as allowed. With `room`, a phone in
   * its meeting, which replaces the person's earlier one there.
   */
  async create(
    identity: Identity,
    person: Person,
    room: JoinedRoom | null = null,
    enrol = false,
  ): Promise<Session | null> {
    if (this.closing) return null;
    await this.readyPromise;
    if (this.closing) return null;
    this.sweep();
    const own = [...this.all.values()].filter(
      (s) => s.companyId === identity.company_id && s.userId === identity.user_id,
    );
    const stopped = own
      .filter((s) => s.stoppedAt !== null)
      .sort((a, b) => (a.stoppedAt ?? 0) - (b.stoppedAt ?? 0));
    for (const old of stopped.slice(0, -MAX_STOPPED_SESSIONS_PER_USER)) this.evict(old);
    const earlier = room
      ? own.filter(
          (s) =>
            !s.device &&
            s.room?.companyId === room.companyId &&
            s.room?.roomId === room.roomId &&
            s.stoppedAt === null,
        )
      : [];

    let remoteEarlier: SharedSession[] = [];
    if (this.cluster) {
      const liveCluster = await this.cluster.liveUserSessions(
        identity.company_id,
        identity.user_id,
        this.context.now(),
        UNCONNECTED_SESSION_TTL_MS,
      );
      const localIds = new Set(own.map((s) => s.id));
      const remoteLive = liveCluster.filter((s) => !localIds.has(s.id));
      remoteEarlier = room
        ? remoteLive.filter((s) => !s.device && s.room?.roomId === room.roomId)
        : [];
      const totalOpen =
        own.length - stopped.length - earlier.length + (remoteLive.length - remoteEarlier.length);
      if (totalOpen >= MAX_LIVE_SESSIONS_PER_USER) return null;
    } else if (own.length - stopped.length - earlier.length >= MAX_LIVE_SESSIONS_PER_USER) {
      return null;
    }

    const id = newId("ses");
    const scope = { company_id: identity.company_id, user_id: identity.user_id };
    const localRoom = room instanceof RoomMeeting ? room : null;
    const session: Session = {
      ...this.blank(id, identity.company_id, identity.user_id, person),
      // An enrolment is no meeting: no calendar and nothing kept for the slow path.
      prefetch: enrol ? null : (this.context.grouping?.planner.prefetch(scope) ?? null),
      enrol,
      room,
      localRoom,
      meetingId: room?.meetingId ?? null,
      record:
        this.slow && !enrol
          ? new SessionRecord(this.slow, this.context.log, scope, id, () => session.person)
          : null,
    };
    this.all.set(session.id, session);
    if (this.cluster) {
      await this.cluster.saveSession(this.toShared(session, null));
      if (session.meetingId && !enrol) {
        await this.cluster.trackMeetingSession(session.companyId, session.meetingId, session.id);
      }
    }
    // After the new one is there, so that the seat stays theirs.
    for (const old of earlier) {
      const { connection } = old;
      await this.stop(old, "replaced");
      connection?.expire();
    }
    if (this.cluster) {
      for (const old of remoteEarlier) {
        old.stoppedAt = this.context.now();
        await this.cluster.saveSession(old);
        await this.cluster.publishControl({
          t: "session.stop",
          session_id: old.id,
          reason: "replaced",
        });
      }
    }
    return session;
  }

  /** 404 outside the company (its existence is not revealed), 403 for a colleague's session. */
  async find(id: string, identity: Identity): Promise<Session | 403 | 404> {
    let session = this.all.get(id);
    if (!session && this.cluster) {
      await this.readyPromise;
      const shared = await this.cluster.getSession(id);
      if (!shared) return 404;
      if (
        (shared.unconnectedSince !== null &&
          this.context.now() - shared.unconnectedSince >= UNCONNECTED_SESSION_TTL_MS) ||
        (shared.stoppedAt !== null &&
          this.context.now() - shared.stoppedAt >= STOPPED_SESSION_TTL_MS)
      ) {
        await this.cluster.deleteSession(shared);
        return 404;
      }
      if (shared.companyId !== identity.company_id) return 404;
      if (shared.userId !== identity.user_id) return 403;
      const scope = { company_id: shared.companyId, user_id: shared.userId };
      const ownedElsewhere = shared.owner !== null && shared.owner !== this.cluster.instanceId;
      let room: JoinedRoom | null = null;
      let localRoom: RoomMeeting | null = null;
      if (shared.device && shared.room && !ownedElsewhere) {
        localRoom = new RoomMeeting({
          companyId: shared.room.companyId,
          roomId: shared.room.roomId,
          roomName: shared.room.roomName,
          meetingId: shared.room.meetingId,
          profile: shared.room.profile,
          interpreterAllowed: shared.room.interpreterAllowed,
          greetingOn: shared.room.greetingOn,
        });
        room = localRoom;
      } else if (shared.room) {
        room = this.getOrCreateRemoteRoom(shared.room);
      }
      session = {
        ...this.blank(shared.id, shared.companyId, shared.userId, shared.person),
        stoppedAt: shared.stoppedAt,
        unconnectedSince: shared.unconnectedSince,
        prefetch:
          shared.enrol || shared.device || ownedElsewhere
            ? null
            : (this.context.grouping?.planner.prefetch(scope) ?? null),
        enrol: shared.enrol,
        device: shared.device,
        room,
        localRoom,
        meetingId: shared.meetingId,
        record:
          this.slow && !shared.enrol && !shared.device && !ownedElsewhere
            ? new SessionRecord(
                this.slow,
                this.context.log,
                scope,
                shared.id,
                () => session?.person ?? shared.person,
              )
            : null,
      };
      if (localRoom) {
        const s = session;
        localRoom.door.changed = () => s.connection?.knock();
        this.rooms.set(`${localRoom.companyId} ${localRoom.roomId}`, s);
      }
      if (!ownedElsewhere) this.all.set(session.id, session);
      return session;
    }
    if (!session || session.companyId !== identity.company_id) return 404;
    if (expired(session, this.context.now())) {
      this.evict(session);
      return 404;
    }
    return session.userId === identity.user_id ? session : 403;
  }

  /** Evicts what has outlived its time limit, and applies the limits of live captures. */
  sweep(): void {
    const now = this.context.now();
    for (const session of this.all.values()) {
      if (expired(session, now)) {
        this.evict(session);
        continue;
      }
      session.connection?.tick();
      if (
        this.cluster &&
        session.stoppedAt === null &&
        session.connection !== null &&
        now - session.lastSyncedAt >= SESSION_RENEW_MS
      ) {
        this.syncSessionRecord(session);
      }
    }
  }

  private evict(session: Session): void {
    this.all.delete(session.id);
    for (const [key, keeper] of this.keepers) if (keeper === session) this.keepers.delete(key);
    session.connection?.expire();
    // A session nobody came back to has stopped too.
    this.ended(session, "expired");
    if (this.cluster) void this.cluster.deleteSession(session).catch(() => {});
    this.context.log("session_evicted", { session_id: session.id });
  }

  /** One socket per session: a new one replaces the old one, which stops capturing. */
  attach(session: Session, socket: Socket): Connection {
    if (!this.all.has(session.id)) {
      // A session claimed onto this instance on reconnect: materialize local host state.
      if (session.device && session.room && !session.localRoom) {
        const room = new RoomMeeting({
          companyId: session.room.companyId,
          roomId: session.room.roomId,
          roomName: session.room.roomName,
          meetingId: session.room.meetingId,
          profile: session.room.profile,
          interpreterAllowed: session.room.interpreterAllowed,
          greetingOn: session.room.greetingOn,
        });
        room.door.changed = () => session.connection?.knock();
        session = { ...session, room, localRoom: room };
        this.rooms.set(`${room.companyId} ${room.roomId}`, session);
      }
      this.all.set(session.id, session);
    }
    session.connection?.replace();
    session.connection = new Connection(session, socket, this.context);
    session.unconnectedSince = null;
    if (this.cluster) {
      this.syncSessionRecord(session);
      void this.cluster
        .publishControl({
          t: "session.claim",
          session_id: session.id,
          owner: this.cluster.instanceId,
        })
        .catch(() => {});
    }
    return session.connection;
  }

  private localStop(session: Session, reason = "user"): void {
    if (session.connection) session.connection.stop(reason);
    else this.ended(session, reason);
  }

  async stop(session: Session, reason = "user"): Promise<void> {
    this.localStop(session, reason);
    if (this.cluster) {
      await this.cluster.publishControl({
        t: "session.stop",
        session_id: session.id,
        reason,
      });
    }
  }

  /** Injects a fake ASR line into a live local or peer dev session. */
  async devSay(
    id: string,
    text: string,
    source: AudioSource,
    speaker_user_id: string,
    injectLocal: (text: string) => void,
  ): Promise<boolean> {
    const local = this.all.get(id);
    const stream = local?.connection?.fakeStream(source);
    if (local && stream) {
      if (source !== "mic" || speaker_user_id === local.userId) injectLocal(text);
      return true;
    }
    if (!this.cluster) return false;
    const shared = await this.cluster.getSession(id);
    if (
      !shared ||
      shared.stoppedAt !== null ||
      !shared.owner ||
      shared.owner === this.cluster.instanceId
    )
      return false;
    await this.cluster.publishControl({
      t: "dev.say",
      session_id: id,
      text,
      source,
      speaker_user_id,
    });
    return true;
  }

  /** The person, or the room device, may no longer act: their sessions stop, sockets close. */
  revoke(companyId: string, userId: string): void {
    this.localRevoke(companyId, userId);
    if (this.cluster) {
      void this.cluster
        .publishControl({ t: "revoke", company_id: companyId, user_id: userId })
        .catch(() => {});
    }
  }

  private localRevoke(companyId: string, userId: string): void {
    for (const session of this.all.values()) {
      if (session.companyId !== companyId || session.userId !== userId) continue;
      const { connection } = session;
      connection?.discardEnrolment();
      this.localStop(session, "user");
      connection?.expire();
    }
  }

  /** Who holds an open socket, each once. */
  connected(): { company_id: string; user_id: string }[] {
    const found = new Map<string, { company_id: string; user_id: string }>();
    for (const { companyId, userId, connection, device } of this.all.values())
      if (connection && !device)
        found.set(`${companyId} ${userId}`, { company_id: companyId, user_id: userId });
    return [...found.values()];
  }

  /** The devices that hold a room meeting, connected or not. */
  roomDevices(): { company_id: string; device_id: string }[] {
    return [...this.rooms.values()].map((s) => ({ company_id: s.companyId, device_id: s.userId }));
  }

  /** To the sockets of that person in that company, and to nobody else. */
  notify(notification: Notification): void {
    for (const session of this.all.values())
      if (session.companyId === notification.company_id && session.userId === notification.user_id)
        session.connection?.notify(notification);
  }

  /** Drains active sessions and shuts down cluster transport within a bounded timeout. */
  async close(timeoutMs = SHUTDOWN_DRAIN_TIMEOUT_MS): Promise<void> {
    await this.finishAll(timeoutMs);
  }

  /** The gateway is going away: what the open sessions heard is handed on first. */
  async finishAll(timeoutMs = SHUTDOWN_DRAIN_TIMEOUT_MS): Promise<void> {
    this.closing = true;
    this.ctrlUnsub?.();
    this.ctrlUnsub = null;
    const open = [...this.all.values()];
    const activeMeetings: {
      companyId: string;
      userId: string;
      meetingId: string;
      sessionId: string;
    }[] = [];
    for (const session of open) {
      if (session.stoppedAt === null) {
        session.stoppedAt = this.context.now();
        this.syncSessionRecord(session);
        if (!session.device && session.meetingId) {
          activeMeetings.push({
            companyId: session.companyId,
            userId: session.userId,
            meetingId: session.meetingId,
            sessionId: session.id,
          });
        }
      }
      session.connection?.replace();
    }
    const drain = Promise.allSettled([
      ...open.map((session) => session.record?.finish("shutdown")),
      ...[...this.rooms.values()].map((session) =>
        this.devices
          ?.endSession(session.companyId, session.id, "shutdown")
          .catch((error) => this.unrecorded(session.id, error)),
      ),
      ...[...this.roomHostUnsubs.values()].map((unsub) => unsub().catch(() => {})),
    ]).then(async () => {
      if (!this.slow || activeMeetings.length === 0) return;
      await Promise.allSettled(
        activeMeetings.map(async ({ companyId, userId, meetingId, sessionId }) => {
          const remaining = this.cluster
            ? await this.cluster
                .untrackMeetingSession(companyId, meetingId, sessionId)
                .catch(() => 0)
            : 0;
          if (remaining > 0) return;
          const repo = this.slow?.storage.forCompany({ company_id: companyId, user_id: userId });
          await repo?.endMeeting(meetingId).catch((error) => this.unrecorded(sessionId, error));
        }),
      );
    });
    const timedOut = await withTimeout(drain, timeoutMs);
    if (timedOut) {
      this.context.log("shutdown_drain_timeout", { count: open.length, ms: timeoutMs });
    }
    this.roomHostUnsubs.clear();
    if (this.cluster) {
      await withTimeout(
        this.cluster.shutdown().catch((error) => {
          this.context.log("cluster_failed", { code: errorCode(error) });
        }),
        timeoutMs,
      );
    }
  }
}

async function withTimeout(work: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  if (timeoutMs <= 0) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work.then(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
