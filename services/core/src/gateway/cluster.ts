// Shared gateway cluster coordination over Valkey (or in-memory hub in offline tests).
// Allows N gateway tasks behind a load balancer without sticky cookies (D-048 / #91). Never stores
// audio or spoken sentences: finished lines travel over Pub/Sub only while live (AGENTS.md 8.4, 9.4).
import type { AudioSource, Language, Profile, TranslationPayload } from "@ignis/contracts";
import type { Participant } from "../intelligence/types.ts";
import type { Log } from "../log.ts";
import type { ClusterTransport } from "./cluster-transport.ts";
import type { Answer } from "./door.ts";
import type { Heard } from "./fastpath.ts";
import type { Person } from "./participants.ts";
import type { Phone } from "./room.ts";
import { RemoteRoom } from "./room-rpc.ts";
import type { Claim } from "./seats.ts";

export {
  type ClusterTransport,
  MemoryClusterHub,
  valkeyClusterTransport,
} from "./cluster-transport.ts";
export { attachRoomHost, RemoteRoom, withAgo } from "./room-rpc.ts";

/** Subset of a session stored in Valkey (no text, no audio, no keys). */
export interface RoomRef {
  companyId: string;
  roomId: string;
  roomName: string;
  meetingId: string;
  profile: Profile;
  interpreterAllowed: boolean;
  greetingOn: boolean;
}

export interface SharedSession {
  id: string;
  companyId: string;
  userId: string;
  person: Person;
  enrol: boolean;
  device: boolean;
  room: RoomRef | null;
  meetingId: string | null;
  owner: string | null;
  stoppedAt: number | null;
  unconnectedSince: number | null;
  createdAt: number;
}

export interface RoomRecord {
  owner: string;
  deviceSessionId: string;
  room: RoomRef;
  started: boolean;
  ended: boolean;
}

export interface ClusterMeetingMember {
  memberId: string;
  owner: string;
  company_id: string;
  key: string;
  meeting_id: string | null;
  user_id: string;
  email: string;
  invitees: string[];
}

export type ControlMessage =
  | { t: "session.claim"; session_id: string; owner: string }
  | { t: "session.stop"; session_id: string; reason: string }
  | { t: "revoke"; company_id: string; user_id: string }
  | { t: "discard_enrol"; company_id: string; user_id: string }
  | {
      t: "dev.say";
      session_id: string;
      text: string;
      source: AudioSource;
      speaker_user_id: string;
    };

export type MeetingBusMessage =
  | { t: "m.join"; member: ClusterMeetingMember }
  | { t: "m.leave"; memberId: string }
  | { t: "m.spk"; memberId: string; from: number; until: number }
  | {
      t: "m.said";
      memberId: string;
      user_id: string;
      email: string;
      invitees: string[];
      heard: Heard;
    };

export type RoomBusMessage =
  | { t: "room.started"; deviceSessionId: string; interpreting: boolean }
  | { t: "room.end"; reason: string }
  | {
      t: "room.state";
      participants: Participant[];
      angles: Record<string, number>;
      interpreting: boolean;
    }
  | { t: "room.interpreting"; active: boolean }
  | { t: "room.asked_word"; expression: string; language: Language }
  | {
      t: "room.seat_updated";
      userId: string;
      released: string | null;
      angles: Record<string, number>;
    }
  | { t: "door.ask"; reqId: string; replyTo: string; userId: string; waitMs: number }
  | { t: "door.cancel"; reqId: string }
  | {
      t: "phone.join";
      reqId: string;
      replyTo: string;
      sessionId: string;
      participant: Participant;
      invitees: string[];
      places: string[];
    }
  | { t: "phone.leave"; sessionId: string; userId: string }
  | { t: "seat.claim"; reqId: string; replyTo: string; sessionId: string; userId: string }
  | { t: "phone.own"; sessionId: string; heard: Heard }
  | { t: "phone.context"; sessionId: string; heard: Heard }
  | { t: "phone.translation"; sessionId: string; payload: TranslationPayload };

export type InboxMessage =
  | { t: "door.answer"; reqId: string; answer: Answer }
  | {
      t: "phone.joined";
      reqId: string;
      participants: Participant[];
      angles: Record<string, number>;
      interpreting: boolean;
    }
  | {
      t: "seat.result";
      reqId: string;
      bound: boolean;
      released: string | null;
      angles: Record<string, number>;
    };

/** Phone-facing & HTTP-facing room contract shared by local RoomMeeting and RemoteRoom. */
export interface JoinedRoom {
  readonly companyId: string;
  readonly roomId: string;
  readonly roomName: string;
  readonly meetingId: string;
  readonly profile: Profile;
  readonly interpreterAllowed: boolean;
  readonly greetingOn: boolean;
  started: boolean;
  ended: boolean;
  readonly voice: {
    readonly on: boolean;
    askedWord(expression: string, language: Language): void;
  } | null;
  readonly door: {
    ask(user_id: string, waitMs: number, gone?: AbortSignal): Promise<Answer>;
  };
  readonly seats: {
    angleOf(user_id: string): number | null;
    claim(user_id: string, now: number, sessionId?: string): Claim | Promise<Claim>;
    release(user_id: string): void;
  };
  listen(phone: Phone): (() => void) | Promise<() => void>;
  participants(): Participant[];
}

const SESSION_TTL_SECONDS = 3600;
const STOPPED_TTL_SECONDS = 900;
const MEETING_TTL_SECONDS = 6 * 3600;
const ROOM_TTL_SECONDS = 6 * 3600;
const RPC_TIMEOUT_MS = 3000;

/** High-level session, meeting grouping, and room coordination shared across gateway tasks. */
export class GatewayCluster {
  private readonly ctrlChannel: string;
  private readonly inboxChannel: string;
  private readonly controlHandlers = new Set<(message: ControlMessage) => void>();
  private readonly pendingRpc = new Map<string, (msg: InboxMessage) => void>();
  private readonly roomBuses = new Map<
    string,
    { unsub: () => Promise<void>; listeners: Set<(msg: RoomBusMessage) => void> }
  >();
  private started: Promise<void> | null = null;
  private ctrlUnsub: (() => Promise<void>) | null = null;
  private inboxUnsub: (() => Promise<void>) | null = null;
  readonly transport: ClusterTransport;

  constructor(transport: ClusterTransport) {
    this.transport = transport;
    this.ctrlChannel = `${transport.prefix}:gw:ctrl`;
    this.inboxChannel = `${transport.prefix}:gw:inbox:${transport.instanceId}`;
  }

  get instanceId(): string {
    return this.transport.instanceId;
  }

  private sessionKey(id: string): string {
    return `${this.transport.prefix}:gw:session:${id}`;
  }

  private userSessionsKey(companyId: string, userId: string): string {
    return `${this.transport.prefix}:gw:user:${companyId}:${userId}`;
  }

  private meetingHashKey(companyId: string, key: string): string {
    return `${this.transport.prefix}:gw:meeting:${companyId}:${key}`;
  }

  private meetingBusChannel(companyId: string, key: string): string {
    return `${this.transport.prefix}:gw:meeting:bus:${companyId}:${key}`;
  }

  private liveMeetingKey(companyId: string, meetingId: string): string {
    return `${this.transport.prefix}:gw:mtg:${companyId}:${meetingId}`;
  }

  private roomRecordKey(companyId: string, roomId: string): string {
    return `${this.transport.prefix}:gw:room:${companyId}:${roomId}`;
  }

  private roomBusChannel(companyId: string, roomId: string): string {
    return `${this.transport.prefix}:gw:room:bus:${companyId}:${roomId}`;
  }

  async ensureStarted(): Promise<void> {
    if (!this.started) {
      this.started = (async () => {
        this.ctrlUnsub = await this.transport.subscribe(this.ctrlChannel, (raw) => {
          const msg = safeJson<ControlMessage>(raw);
          if (!msg) return;
          for (const handler of [...this.controlHandlers]) handler(msg);
        });
        this.inboxUnsub = await this.transport.subscribe(this.inboxChannel, (raw) => {
          const msg = safeJson<InboxMessage>(raw);
          if (!msg) return;
          const resolver = this.pendingRpc.get(msg.reqId);
          if (resolver) {
            this.pendingRpc.delete(msg.reqId);
            resolver(msg);
          }
        });
      })();
    }
    await this.started;
  }

  onControl(handler: (message: ControlMessage) => void): () => void {
    this.controlHandlers.add(handler);
    return () => {
      this.controlHandlers.delete(handler);
    };
  }

  async publishControl(message: ControlMessage): Promise<void> {
    await this.transport.publish(this.ctrlChannel, JSON.stringify(message));
  }

  async publishInbox(replyTo: string, message: InboxMessage): Promise<void> {
    const channel = `${this.transport.prefix}:gw:inbox:${replyTo}`;
    await this.transport.publish(channel, JSON.stringify(message));
  }

  async saveSession(session: SharedSession): Promise<void> {
    const ttl = session.stoppedAt === null ? SESSION_TTL_SECONDS : STOPPED_TTL_SECONDS;
    await this.transport.set(this.sessionKey(session.id), JSON.stringify(session), ttl);
    const uKey = this.userSessionsKey(session.companyId, session.userId);
    if (session.stoppedAt === null) {
      await this.transport.hset(
        uKey,
        session.id,
        JSON.stringify({ roomId: session.room?.roomId ?? null }),
        SESSION_TTL_SECONDS,
      );
    } else {
      await this.transport.hdel(uKey, session.id);
    }
  }

  async getSession(id: string): Promise<SharedSession | null> {
    const raw = await this.transport.get(this.sessionKey(id));
    return raw ? safeJson<SharedSession>(raw) : null;
  }

  async deleteSession(session: Pick<SharedSession, "id" | "companyId" | "userId">): Promise<void> {
    await this.transport.del(this.sessionKey(session.id));
    await this.transport.hdel(this.userSessionsKey(session.companyId, session.userId), session.id);
  }

  /** Lists active (non-stopped, non-expired) sessions for a user across all gateway instances. */
  async liveUserSessions(
    companyId: string,
    userId: string,
    now: number,
    unconnectedTimeoutMs: number,
  ): Promise<SharedSession[]> {
    const uKey = this.userSessionsKey(companyId, userId);
    const fields = await this.transport.hgetall(uKey);
    const live: SharedSession[] = [];
    for (const sessionId of Object.keys(fields)) {
      const s = await this.getSession(sessionId);
      const stale =
        !s ||
        s.stoppedAt !== null ||
        (s.unconnectedSince !== null && now - s.unconnectedSince >= unconnectedTimeoutMs);
      if (stale) {
        await this.transport.hdel(uKey, sessionId);
        continue;
      }
      live.push(s);
    }
    return live;
  }

  async getMeetingMembers(companyId: string, key: string): Promise<ClusterMeetingMember[]> {
    const fields = await this.transport.hgetall(this.meetingHashKey(companyId, key));
    const list: ClusterMeetingMember[] = [];
    for (const raw of Object.values(fields)) {
      const parsed = safeJson<ClusterMeetingMember>(raw);
      if (parsed) list.push(parsed);
    }
    return list;
  }

  async addMeetingMember(member: ClusterMeetingMember): Promise<void> {
    await this.transport.hset(
      this.meetingHashKey(member.company_id, member.key),
      member.memberId,
      JSON.stringify(member),
      MEETING_TTL_SECONDS,
    );
  }

  async removeMeetingMember(companyId: string, key: string, memberId: string): Promise<void> {
    await this.transport.hdel(this.meetingHashKey(companyId, key), memberId);
  }

  async publishMeeting(companyId: string, key: string, message: MeetingBusMessage): Promise<void> {
    await this.transport.publish(this.meetingBusChannel(companyId, key), JSON.stringify(message));
  }

  async subscribeMeeting(
    companyId: string,
    key: string,
    listener: (message: MeetingBusMessage) => void,
  ): Promise<() => Promise<void>> {
    return this.transport.subscribe(this.meetingBusChannel(companyId, key), (raw) => {
      const msg = safeJson<MeetingBusMessage>(raw);
      if (msg) listener(msg);
    });
  }

  /** Tracks which live sessions currently reference a meeting row across gateway tasks. */
  async trackMeetingSession(
    companyId: string,
    meetingId: string,
    sessionId: string,
  ): Promise<void> {
    await this.transport.hset(
      this.liveMeetingKey(companyId, meetingId),
      sessionId,
      "1",
      MEETING_TTL_SECONDS,
    );
  }

  /** Removes a stopped session and returns how many open sessions still reference this meeting. */
  async untrackMeetingSession(
    companyId: string,
    meetingId: string,
    sessionId: string,
  ): Promise<number> {
    const key = this.liveMeetingKey(companyId, meetingId);
    await this.transport.hdel(key, sessionId);
    const remaining = await this.transport.hgetall(key);
    return Object.keys(remaining).length;
  }

  async saveRoom(record: RoomRecord): Promise<void> {
    await this.transport.set(
      this.roomRecordKey(record.room.companyId, record.room.roomId),
      JSON.stringify(record),
      ROOM_TTL_SECONDS,
    );
  }

  async getRoom(companyId: string, roomId: string): Promise<RoomRecord | null> {
    const raw = await this.transport.get(this.roomRecordKey(companyId, roomId));
    return raw ? safeJson<RoomRecord>(raw) : null;
  }

  async publishRoom(companyId: string, roomId: string, message: RoomBusMessage): Promise<void> {
    await this.transport.publish(this.roomBusChannel(companyId, roomId), JSON.stringify(message));
  }

  async subscribeRoom(
    companyId: string,
    roomId: string,
    listener: (message: RoomBusMessage) => void,
  ): Promise<() => Promise<void>> {
    const key = `${companyId} ${roomId}`;
    let entry = this.roomBuses.get(key);
    if (!entry) {
      const listeners = new Set<(message: RoomBusMessage) => void>();
      const unsub = await this.transport.subscribe(
        this.roomBusChannel(companyId, roomId),
        (raw) => {
          const msg = safeJson<RoomBusMessage>(raw);
          if (!msg) return;
          for (const fn of [...listeners]) fn(msg);
        },
      );
      entry = { unsub, listeners };
      this.roomBuses.set(key, entry);
    }
    entry.listeners.add(listener);
    return async () => {
      entry.listeners.delete(listener);
      if (entry.listeners.size === 0 && this.roomBuses.get(key) === entry) {
        this.roomBuses.delete(key);
        await entry.unsub();
      }
    };
  }

  /** Sends an RPC over the room bus and awaits a direct reply on this instance's inbox. */
  async roomRpc<R extends InboxMessage>(
    companyId: string,
    roomId: string,
    reqId: string,
    build: (replyTo: string) => RoomBusMessage,
    timeoutMs = RPC_TIMEOUT_MS,
    signal?: AbortSignal,
    onAbort?: () => void,
  ): Promise<R | null> {
    await this.ensureStarted();
    if (signal?.aborted) return null;
    return new Promise<R | null>((resolve) => {
      let settled = false;
      const done = (value: R | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", aborted);
        this.pendingRpc.delete(reqId);
        resolve(value);
      };
      const aborted = () => {
        onAbort?.();
        done(null);
      };
      const timer = setTimeout(() => done(null), timeoutMs);
      signal?.addEventListener("abort", aborted, { once: true });
      this.pendingRpc.set(reqId, (msg) => done(msg as R));
      void this.publishRoom(companyId, roomId, build(this.instanceId)).catch(() => done(null));
    });
  }

  /** Opens a remote JoinedRoom proxy backed by Valkey for `/join` or a joined phone socket. */
  remoteRoom(ref: RoomRef, log: Log): RemoteRoom {
    return new RemoteRoom(this, ref, log);
  }

  async shutdown(): Promise<void> {
    for (const [reqId, resolver] of this.pendingRpc) {
      this.pendingRpc.delete(reqId);
      resolver({ t: "door.answer", reqId, answer: "not_admitted" });
    }
    for (const entry of [...this.roomBuses.values()]) await entry.unsub();
    this.roomBuses.clear();
    await this.ctrlUnsub?.();
    await this.inboxUnsub?.();
    this.ctrlUnsub = null;
    this.inboxUnsub = null;
    this.started = null;
  }
}

function safeJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
