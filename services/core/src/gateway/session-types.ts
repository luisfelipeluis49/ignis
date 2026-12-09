// Shared session lifecycle constants, types, and pure helpers (AGENTS.md 13.1, 13.2).
import type { AudioSource, ClientMessage, Profile, SessionMode } from "@ignis/contracts";
import type { AsrAdapter } from "../asr/types.ts";
import { DEFAULT_SETTINGS, type DecisionSettings } from "../intelligence/index.ts";
import type { PragmaticEntry } from "../intelligence/pragmatics.ts";
import type { ContextPack, GlossaryTerm } from "../intelligence/types.ts";
import type { Log } from "../log.ts";
import type { PackStore } from "../memory/packstore.ts";
import { FakeModel } from "../models/fake.ts";
import type { ModelPort } from "../models/types.ts";
import type { CompanyRepository, Scope } from "../storage/index.ts";
import type { AskedWordAudio } from "../tts/cache.ts";
import type { Voice } from "../voice/index.ts";
import type { Job } from "../workers/queue.ts";
import type { JoinedRoom } from "./cluster.ts";
import type { Connection } from "./connection.ts";
import { createFastLog, type FastLog } from "./fastlog.ts";
import type { FastPath, Heard } from "./fastpath.ts";
import type { Listened, ListenerMeter } from "./listener.ts";
import type { Meetings, Membership } from "./meetings.ts";
import type { Person } from "./participants.ts";
import type { Plan, Planner, Prefetch } from "./planner.ts";
import type { SessionRecord } from "./record.ts";
import type { RoomMeeting } from "./room.ts";
import type { Source } from "./source.ts";
import type { SpokenWords } from "./spoken.ts";

export const CLOSE_REPLACED = 4001;
export const SOCKET_OPEN = 1;
export const CLOSE_EXPIRED = 1000;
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

export interface Capture {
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
  /** Last session clock timestamp when cluster routing metadata was written. */
  lastSyncedAt: number;
}

/** Counts only, across all sessions. */
export interface FrameCounters {
  accepted: number;
  rejected: number;
}

export interface SessionContext {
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
export const oneVoice = ({ words }: Heard): boolean =>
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

export const defaultCards = (): CardOptions => ({
  model: new FakeModel(),
  settings: DEFAULT_SETTINGS,
  log: createFastLog(),
});

/** What neither a desktop meeting nor practice serves: refused on their sockets. */
export const notServedYet = (message: ClientMessage): boolean =>
  message.type === "seat.claim" ||
  (message.type === "session.start" &&
    (message.mode === "voice_enrol" || message.sources.includes("room")));

/** Returns true when a stopped or unconnected session has passed its TTL. */
export function expired(session: Session, now: number): boolean {
  const { stoppedAt, unconnectedSince } = session;
  if (stoppedAt !== null) return now - stoppedAt >= STOPPED_SESSION_TTL_MS;
  return unconnectedSince !== null && now - unconnectedSince >= UNCONNECTED_SESSION_TTL_MS;
}

/** Returns true when monthly listener-help allowance is enabled, capped, and exhausted. */
export function isSystemCapped(plan: Plan | null): boolean {
  return (
    plan?.listener.enabled === true &&
    plan.listener.leftSeconds !== null &&
    plan.listener.leftSeconds <= 0
  );
}

/** Awaits `work` up to `timeoutMs`, returning true when the timeout expired first. */
export async function withTimeout(work: Promise<unknown>, timeoutMs: number): Promise<boolean> {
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
