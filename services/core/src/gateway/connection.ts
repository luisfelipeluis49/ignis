// Per-socket WebSocket stream connection lifecycle, framing, and control handling (AGENTS.md 13.1, 13.2).
import {
  type AudioSource,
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
import { errorCode } from "../log.ts";
import type { AskedWordAudio } from "../tts/cache.ts";
import type { Notification } from "../workers/queue.ts";
import {
  type CaptureHost,
  emitSessionState,
  forwardColleagueSentence,
  repackCapture,
  startCapturePipeline,
} from "./connection-capture.ts";
import { startDeviceCapture } from "./connection-room.ts";
import { Enrolment } from "./enrol.ts";
import { newId } from "./ids.ts";
import type { RoomMeeting } from "./room.ts";
import {
  type Capture,
  CLOSE_EXPIRED,
  CLOSE_REPLACED,
  type Session,
  type SessionContext,
  SOCKET_OPEN,
  type Socket,
} from "./session-types.ts";
import { SpokenWords } from "./spoken.ts";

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
  private readonly context: SessionContext;

  constructor(session: Session, socket: Socket, context: SessionContext) {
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
    if (capture) emitSessionState(this.session, (e) => this.emit(e), "stopped", capture);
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
    if (capture?.plan) {
      const { companyId, id } = this.session;
      this.context.grouping?.packs?.remove(companyId, id).catch((error) => {
        this.context.log("pack_unsaved", { session_id: id, code: errorCode(error) });
      });
    }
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

  private captureHost(): CaptureHost {
    return {
      setCapture: (capture) => {
        this.capture = capture;
      },
      isCurrent: (capture) => this.capture === capture,
      clearReported: () => this.reported.clear(),
      endCapture: () => this.endCapture(),
      emit: (event) => this.emit(event),
      error: (code, message) => this.error(code, message),
      sendAudio: (packet) => this.sendAudio(packet),
      stop: (reason) => this.stop(reason),
      sendState: (status, capture) =>
        emitSessionState(this.session, (e) => this.emit(e), status, capture),
      knock: () => this.knock(),
      colleague: (capture, heard) =>
        forwardColleagueSentence(this.session, this.context, capture, heard),
      repack: (capture) => repackCapture(this.session, this.context, capture),
      spokenWords: (audio) => this.spokenWords(audio),
      capSystemAudio: (capture) => this.capSystemAudio(capture),
      seat: () => this.seat(),
    };
  }

  private startDevice(room: RoomMeeting): Promise<void> {
    return startDeviceCapture(this.session, this.context, room, this.captureHost());
  }

  private start(
    mode: SessionMode,
    profile: Profile,
    names: Set<AudioSource>,
    client: ClientInfo,
    hint: string | null,
  ): Promise<void> {
    return startCapturePipeline(this.session, this.context, this.captureHost(), {
      mode,
      profile,
      names,
      client,
      hint,
    });
  }

  /** Logged as an id and a verdict only (16.4); storage comes in M4. */
  private feedback(id: string, verdict: "helpful" | "wrong" | "dismissed"): void {
    const known = this.session.shown.has(id);
    this.context.cards.log("card_feedback", {
      session_id: this.session.id,
      ...(known ? { intervention_id: id, verdict } : { outcome: "unknown_intervention" }),
    });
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
}
