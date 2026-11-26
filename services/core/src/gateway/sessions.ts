// Sessions and the stream socket (AGENTS.md 13.1, 13.2). State is held in memory (debt:
// Valkey-backed resume, 10.10). Audio goes from the socket to the recogniser (source.ts) and is
// never kept, logged or written anywhere.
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
import type { ContextPack, GlossaryTerm } from "../intelligence/types.ts";
import { errorCode, type Log } from "../log.ts";
import { withOnIgnis } from "../memory/pack.ts";
import type { PackStore } from "../memory/packstore.ts";
import { FakeModel } from "../models/fake.ts";
import type { ModelPort } from "../models/types.ts";
import type { CompanyRepository, Scope } from "../storage/index.ts";
import type { AskedWordAudio } from "../tts/cache.ts";
import type { Notification } from "../workers/queue.ts";
import { createFastLog, type FastLog } from "./fastlog.ts";
import { FastPath, type Heard } from "./fastpath.ts";
import { newId } from "./ids.ts";
import { type Listened, ListenerMeter, newListened } from "./listener.ts";
import { loud, type Meetings, type Membership } from "./meetings.ts";
import { type Person, sessionPack } from "./participants.ts";
import type { Plan, Planner, Prefetch } from "./planner.ts";
import { SessionRecord, type SlowPathDeps } from "./record.ts";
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
  /** What the planner made; null in practice, without storage or when it failed. */
  plan: Plan | null;
  /** The meeting's group (9.4); null when the calendar gave no meeting. */
  member: Membership | null;
  /** Listener help's time; null while it is off (F4, D-042). */
  listener: ListenerMeter | null;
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
  /** The row of the meeting this session joined. */
  meetingId: string | null;
  /** What is kept for the slow path; null without one. */
  readonly record: SessionRecord | null;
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
}

/** What the fast path needs. Its deadlines are on the wall clock, not on `now`. */
export interface CardOptions {
  model: ModelPort;
  settings: DecisionSettings;
  log: FastLog;
  /** Gate entries of a session without a compiled pack. */
  terms?: readonly GlossaryTerm[];
}

const defaultCards = (): CardOptions => ({
  model: new FakeModel(),
  settings: DEFAULT_SETTINGS,
  log: createFastLog(),
});

/** Contract values no code serves yet (M7): refused as before they were in the contract. */
export const notServedYet = (message: ClientMessage): boolean =>
  message.type === "seat.claim" ||
  (message.type === "session.start" &&
    (message.mode === "voice_enrol" || message.sources.includes("room")));

function expired(session: Session, now: number): boolean {
  const { stoppedAt, unconnectedSince } = session;
  if (stoppedAt !== null) return now - stoppedAt >= STOPPED_SESSION_TTL_MS;
  return unconnectedSince !== null && now - unconnectedSince >= UNCONNECTED_SESSION_TTL_MS;
}

/** One socket. `seq` increases by one per socket (13.1). */
export class Connection {
  private seq = 0;
  /** Of the audio frames down, per socket. */
  private down = 0;
  private capture: Capture | null = null;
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
    for (const source of this.capture.sources.values()) source.pauseIfSilent(limits.silencePauseMs);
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

  /** An event of the slow path (13.2), for a socket of its user. */
  notify({ type, payload }: Notification): void {
    this.emit({ type, payload } as Pick<ServerEvent, "type" | "payload">);
  }

  /** Ends capture for good: a session.stop message or POST /sessions/{id}/stop. */
  stop(reason = "user"): void {
    this.session.stoppedAt ??= this.context.now();
    const capture = this.endCapture();
    this.context.ended(this.session, reason);
    if (capture) this.sendState("stopped", capture);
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
    const source = name && capture?.sources.get(name);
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
    if (!validateClientMessage(data) || notServedYet(data as ClientMessage))
      return this.error("invalid_message", "not a client message of the contract");
    if (data.type === "session.stop") {
      this.context.log("session_stopped", { session_id: this.session.id });
      return this.stop();
    }
    if (data.type === "vad") {
      if (data.speaking) this.capture?.sources.get(data.source)?.speech();
      return;
    }
    if (data.type === "card.feedback") return this.feedback(data.intervention_id, data.verdict);
    if (data.type === "interrupt") return this.capture?.spoken?.interrupt();
    // doa is accepted and ignored.
    if (data.type !== "session.start") return;
    const hint = data.meeting_hint.calendar_event_id;
    if (this.session.stoppedAt !== null)
      return this.error("session_stopped", "the session was stopped");
    if (this.capture) return this.error("already_started", "the session is already active");
    await this.start(data.mode, data.profile, new Set(data.sources), data.client, hint);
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
    const aloud = mode === "meeting" && !(client.kind === "room" && profile === "boardroom");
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
              if (kind === "asked_answer" && expression) spoken?.say(expression, language);
            },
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
      plan: null,
      member: null,
      listener: null,
    };
    let unavailable = false;
    // The mic first: what waited is handed on in this order, and it covers the system audio.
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
        asr: name === "system" ? systemAsr : asr,
        log,
        now,
        // transcript.line goes to the session owner's socket only (13.2, D-010).
        line: (payload) => {
          if (this.capture === capture) this.emit({ type: "transcript.line", payload });
        },
        heard: (heard) => {
          if (this.capture !== capture) return;
          // First, so that a card of this sentence finds it.
          this.session.record?.heard(heard);
          const helped = capture.fast?.hear(heard) === true;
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
      await Promise.all([...sources.values()].map((source) => source.open()));
      if (planner) capture.plan = await planned;
    } catch (error) {
      if (this.capture !== capture) return;
      this.endCapture();
      log("asr_open_failed", { session_id: this.session.id, code: errorCode(error) });
      return this.error("asr_unavailable", "speech recognition is not available");
    }
    if (this.capture !== capture) return;
    capture.ready = true;
    this.session.record?.begin(mode);
    this.join(capture);
    this.session.startedAt ??= now();
    log("session_started", { session_id: this.session.id, count: sources.size });
    this.sendState("active", capture);
    for (const source of sources.values()) source.flush();
  }

  /** The pack takes effect, the session its row and, with a meeting, its group. */
  private join(capture: Capture): void {
    const { plan } = capture;
    if (!plan) {
      this.session.record?.joined(this.session.meetingId, []);
      return;
    }
    const { companyId, userId, person } = this.session;
    const { meeting } = plan;
    this.session.meetingId = meeting?.meeting_id ?? this.session.meetingId;
    this.session.record?.joined(this.session.meetingId, plan.terms);
    if (meeting) {
      capture.member =
        this.context.grouping?.meetings.join({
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
        }) ?? null;
    }
    this.repack(capture);
    this.listenerHelp(capture, plan);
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
    if (!capture.plan) return;
    const on = capture.member?.users() ?? new Set([this.session.userId]);
    capture.listener?.share(on.size);
    capture.pack = withOnIgnis(capture.plan.pack, on);
    capture.fast?.repack(capture.pack);
    const { companyId, id } = this.session;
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

  private spokenWords(audio: AskedWordAudio): SpokenWords {
    return new SpokenWords({
      audio,
      emit: (event) => this.emit(event),
      frame: (packet) => {
        if (this.socket.readyState === SOCKET_OPEN)
          this.socket.send(encodeFrame(FRAME_SOURCE.down, this.down++, packet));
      },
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
        meeting_id: capture.plan?.meeting?.meeting_id ?? null,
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
  readonly frames: FrameCounters = { accepted: 0, rejected: 0 };
  private readonly context: Context;
  private readonly slow: SlowPathDeps | undefined;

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
  ) {
    this.slow = slow;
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
      grouping,
    };
  }

  /** Once or more for a session that is over. The meeting ends with its last open session. */
  private ended(session: Session, reason: string): void {
    session.stoppedAt ??= this.context.now();
    const written = session.record?.finish(reason);
    const { companyId, userId, meetingId, id } = session;
    if (!meetingId || !this.slow) return;
    const open = [...this.all.values()].some(
      (s) => s.companyId === companyId && s.meetingId === meetingId && s.stoppedAt === null,
    );
    if (open) return;
    const repo = this.slow.storage.forCompany({ company_id: companyId, user_id: userId });
    void written
      ?.then(() => repo.endMeeting(meetingId))
      .catch((error) =>
        this.context.log("meeting_unrecorded", { session_id: id, code: errorCode(error) }),
      );
  }

  get size(): number {
    return this.all.size;
  }

  /** Null when the user already holds as many live sessions as allowed. */
  create(identity: Identity, person: Person): Session | null {
    this.sweep();
    const own = [...this.all.values()].filter(
      (s) => s.companyId === identity.company_id && s.userId === identity.user_id,
    );
    const stopped = own
      .filter((s) => s.stoppedAt !== null)
      .sort((a, b) => (a.stoppedAt ?? 0) - (b.stoppedAt ?? 0));
    for (const old of stopped.slice(0, -MAX_STOPPED_SESSIONS_PER_USER)) this.evict(old);
    if (own.length - stopped.length >= MAX_LIVE_SESSIONS_PER_USER) return null;
    const id = newId("ses");
    const scope = { company_id: identity.company_id, user_id: identity.user_id };
    const session: Session = {
      id,
      companyId: identity.company_id,
      userId: identity.user_id,
      person,
      stoppedAt: null,
      unconnectedSince: this.context.now(),
      connection: null,
      startedAt: null,
      sequences: new Map(),
      shown: new Set(),
      listened: newListened(),
      prefetch: this.context.grouping?.planner.prefetch(scope) ?? null,
      meetingId: null,
      record: this.slow
        ? new SessionRecord(this.slow, this.context.log, scope, id, () => session.person)
        : null,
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

  /** Evicts what has outlived its time limit, and applies the limits of live captures. */
  sweep(): void {
    const now = this.context.now();
    for (const session of this.all.values()) {
      if (expired(session, now)) this.evict(session);
      else session.connection?.tick();
    }
  }

  private evict(session: Session): void {
    this.all.delete(session.id);
    session.connection?.expire();
    // A session nobody came back to has stopped too.
    this.ended(session, "expired");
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
    session.connection?.stop();
    this.ended(session, "user");
  }

  /** The person may no longer act: their sessions stop and their sockets close. */
  revoke(companyId: string, userId: string): void {
    for (const session of this.all.values()) {
      if (session.companyId !== companyId || session.userId !== userId) continue;
      const { connection } = session;
      this.stop(session);
      connection?.expire();
    }
  }

  /** Who holds an open socket, each once. */
  connected(): { company_id: string; user_id: string }[] {
    const found = new Map<string, { company_id: string; user_id: string }>();
    for (const { companyId, userId, connection } of this.all.values())
      if (connection)
        found.set(`${companyId} ${userId}`, { company_id: companyId, user_id: userId });
    return [...found.values()];
  }

  /** To the sockets of that person in that company, and to nobody else. */
  notify(notification: Notification): void {
    for (const session of this.all.values())
      if (session.companyId === notification.company_id && session.userId === notification.user_id)
        session.connection?.notify(notification);
  }

  /** The gateway is going away: what the open sessions heard is handed on first. */
  async finishAll(): Promise<void> {
    const open = [...this.all.values()];
    await Promise.all(open.map((session) => session.record?.finish("shutdown")));
  }
}
