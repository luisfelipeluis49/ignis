// Shared gateway cluster transport and room/session coordination over Valkey (or in-memory hub
// in single-process / offline tests). Allows N gateway tasks behind a load balancer without sticky
// cookies (D-048 / #91). Never stores audio or spoken sentences: finished lines travel over Pub/Sub
// Only while sessions are live (AGENTS.md 8.4, 9.4).
import type { AudioSource, Language, Profile, TranslationPayload } from "@ignis/contracts";
import { Redis } from "iovalkey";
import type { Participant } from "../intelligence/types.ts";
import { errorCode, type Log } from "../log.ts";
import type { Answer } from "./door.ts";
import type { Heard } from "./fastpath.ts";
import { newId } from "./ids.ts";
import type { Person } from "./participants.ts";
import type { Phone, RoomMeeting } from "./room.ts";
import type { Claim } from "./seats.ts";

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

export interface ClusterTransport {
  readonly instanceId: string;
  readonly prefix: string;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  hget(key: string, field: string): Promise<string | null>;
  hset(key: string, field: string, value: string, ttlSeconds: number): Promise<void>;
  hdel(key: string, field: string): Promise<void>;
  hgetall(key: string): Promise<Record<string, string>>;
  publish(channel: string, message: string): Promise<void>;
  subscribe(channel: string, listener: (message: string) => void): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

const SESSION_TTL_SECONDS = 3600;
const STOPPED_TTL_SECONDS = 900;
const MEETING_TTL_SECONDS = 6 * 3600;
const ROOM_TTL_SECONDS = 6 * 3600;
const RPC_TIMEOUT_MS = 3000;

interface Entry {
  value: string;
  expiresAt: number;
}

/** Shared in-memory KV store and Pub/Sub hub so multiple gateways can run in offline tests. */
export class MemoryClusterHub {
  private readonly kv = new Map<string, Entry>();
  private readonly hashes = new Map<string, { fields: Map<string, string>; expiresAt: number }>();
  private readonly channels = new Map<string, Set<(message: string) => void>>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  private kvGet(key: string): string | null {
    const entry = this.kv.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.kv.delete(key);
      return null;
    }
    return entry.value;
  }

  private hashMap(key: string): Map<string, string> | null {
    const entry = this.hashes.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.hashes.delete(key);
      return null;
    }
    return entry.fields;
  }

  connect(prefix = "ignis"): ClusterTransport {
    const instanceId = newId("gw");
    const ownedUnsubs = new Set<() => Promise<void>>();
    return {
      instanceId,
      prefix,
      get: async (key) => this.kvGet(key),
      set: async (key, value, ttlSeconds) => {
        this.kv.set(key, { value, expiresAt: this.now() + ttlSeconds * 1000 });
      },
      del: async (key) => {
        this.kv.delete(key);
        this.hashes.delete(key);
      },
      hget: async (key, field) => this.hashMap(key)?.get(field) ?? null,
      hset: async (key, field, value, ttlSeconds) => {
        let fields = this.hashMap(key);
        if (!fields) {
          fields = new Map();
          this.hashes.set(key, { fields, expiresAt: this.now() + ttlSeconds * 1000 });
        } else {
          const entry = this.hashes.get(key);
          if (entry) entry.expiresAt = this.now() + ttlSeconds * 1000;
        }
        fields.set(field, value);
      },
      hdel: async (key, field) => {
        this.hashMap(key)?.delete(field);
      },
      hgetall: async (key) => {
        const fields = this.hashMap(key);
        return fields ? Object.fromEntries(fields.entries()) : {};
      },
      publish: async (channel, message) => {
        const listeners = this.channels.get(channel);
        if (!listeners) return;
        for (const listener of [...listeners]) listener(message);
      },
      subscribe: async (channel, listener) => {
        let listeners = this.channels.get(channel);
        if (!listeners) {
          listeners = new Set();
          this.channels.set(channel, listeners);
        }
        listeners.add(listener);
        const unsub = async () => {
          listeners.delete(listener);
          if (listeners.size === 0 && this.channels.get(channel) === listeners) {
            this.channels.delete(channel);
          }
          ownedUnsubs.delete(unsub);
        };
        ownedUnsubs.add(unsub);
        return unsub;
      },
      close: async () => {
        for (const unsub of [...ownedUnsubs]) await unsub();
      },
    };
  }
}

/** Valkey-backed ClusterTransport using one command client and one lazily subscribed Pub/Sub client. */
export function valkeyClusterTransport(
  redisUrl: string,
  log: Log,
  prefix = "ignis",
): ClusterTransport {
  const instanceId = newId("gw");
  const connect = (options: object) => {
    const client = new Redis(redisUrl, options);
    client.on("error", (error: unknown) => log("valkey_error", { code: errorCode(error) }));
    return client;
  };
  const cmd = connect({ maxRetriesPerRequest: 1, commandTimeout: 2000 });
  const sub = connect({ enableReadyCheck: false });
  const listeners = new Map<string, Set<(message: string) => void>>();
  const inflight = new Map<string, Promise<void>>();
  let closed = false;

  sub.on("message", (channel: string, message: string) => {
    const set = listeners.get(channel);
    if (!set) return;
    for (const listener of [...set]) listener(message);
  });

  // Re-subscribe active channels automatically after a transient Valkey disconnect.
  sub.on("ready", () => {
    if (closed || listeners.size === 0) return;
    void sub.subscribe(...listeners.keys()).catch(() => {});
  });

  return {
    instanceId,
    prefix,
    async get(key) {
      return cmd.get(key);
    },
    async set(key, value, ttlSeconds) {
      await cmd.set(key, value, "EX", Math.max(1, Math.ceil(ttlSeconds)));
    },
    async del(key) {
      await cmd.del(key);
    },
    async hget(key, field) {
      return cmd.hget(key, field);
    },
    async hset(key, field, value, ttlSeconds) {
      await cmd.hset(key, field, value);
      await cmd.expire(key, Math.max(1, Math.ceil(ttlSeconds)));
    },
    async hdel(key, field) {
      await cmd.hdel(key, field);
    },
    async hgetall(key) {
      return (await cmd.hgetall(key)) ?? {};
    },
    async publish(channel, message) {
      if (closed) return;
      await cmd.publish(channel, message);
    },
    async subscribe(channel, listener) {
      let set = listeners.get(channel);
      let pending = inflight.get(channel);
      if (!set) {
        set = new Set();
        listeners.set(channel, set);
        set.add(listener);
        pending = sub.subscribe(channel).then(() => {});
        inflight.set(channel, pending);
        try {
          await pending;
        } finally {
          if (inflight.get(channel) === pending) inflight.delete(channel);
        }
      } else {
        set.add(listener);
        if (pending) await pending;
      }
      return async () => {
        const current = listeners.get(channel);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          listeners.delete(channel);
          if (!closed) await sub.unsubscribe(channel).catch(() => {});
        }
      };
    },
    async close() {
      closed = true;
      listeners.clear();
      sub.disconnect();
      cmd.disconnect();
    },
  };
}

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

/**
 * Registers a local RoomMeeting on its owning device task so remote phone tasks and HTTP `/join`
 * requests can knock, listen, claim seats, receive transcripts/translations, and stop on room end.
 */
export async function attachRoomHost(
  cluster: GatewayCluster,
  room: RoomMeeting,
  log: Log,
): Promise<() => Promise<void>> {
  await cluster.ensureStarted();
  const { companyId, roomId } = room;
  const remotePhones = new Map<string, { unlisten: () => void }>();
  const knocks = new Map<string, AbortController>();

  const snapshot = (): RoomBusMessage => ({
    t: "room.state",
    participants: room.participants(),
    angles: seatAngles(room),
    interpreting: room.voice?.on === true,
  });

  const publishState = () => {
    void cluster
      .publishRoom(companyId, roomId, snapshot())
      .catch((error) => log("room_sync_failed", { code: errorCode(error) }));
  };

  const unsub = await cluster.subscribeRoom(companyId, roomId, (msg) => {
    if (msg.t === "door.ask") {
      const ac = new AbortController();
      knocks.set(msg.reqId, ac);
      void room.door.ask(msg.userId, msg.waitMs, ac.signal).then((answer) => {
        knocks.delete(msg.reqId);
        return cluster
          .publishInbox(msg.replyTo, { t: "door.answer", reqId: msg.reqId, answer })
          .catch((error) => log("room_sync_failed", { code: errorCode(error) }));
      });
      return;
    }
    if (msg.t === "door.cancel") {
      knocks.get(msg.reqId)?.abort();
      knocks.delete(msg.reqId);
      return;
    }
    if (msg.t === "phone.join") {
      remotePhones.get(msg.sessionId)?.unlisten();
      const unlisten = room.listen({
        participant: msg.participant,
        session_id: msg.sessionId,
        invitees: new Set(msg.invitees),
        places: msg.places,
        own: (heard) => {
          void cluster
            .publishRoom(companyId, roomId, { t: "phone.own", sessionId: msg.sessionId, heard })
            .catch((error) => log("room_sync_failed", { code: errorCode(error) }));
        },
        context: (heard) => {
          void cluster
            .publishRoom(companyId, roomId, {
              t: "phone.context",
              sessionId: msg.sessionId,
              heard,
            })
            .catch((error) => log("room_sync_failed", { code: errorCode(error) }));
        },
        translation: (payload) => {
          void cluster
            .publishRoom(companyId, roomId, {
              t: "phone.translation",
              sessionId: msg.sessionId,
              payload,
            })
            .catch((error) => log("room_sync_failed", { code: errorCode(error) }));
        },
        changed: publishState,
      });
      remotePhones.set(msg.sessionId, { unlisten });
      void cluster
        .publishInbox(msg.replyTo, {
          t: "phone.joined",
          reqId: msg.reqId,
          participants: room.participants(),
          angles: seatAngles(room),
          interpreting: room.voice?.on === true,
        })
        .catch((error) => log("room_sync_failed", { code: errorCode(error) }));
      publishState();
      return;
    }
    if (msg.t === "room.asked_word") {
      room.voice?.askedWord(msg.expression, msg.language);
      return;
    }
    if (msg.t === "phone.leave") {
      const existing = remotePhones.get(msg.sessionId);
      if (existing) {
        remotePhones.delete(msg.sessionId);
        existing.unlisten();
      }
      if (!room.sessionOf(msg.userId)) room.seats.release(msg.userId);
      publishState();
      return;
    }
    if (msg.t === "seat.claim") {
      const { bound, released } = room.seats.claim(msg.userId, performance.now());
      const angles = seatAngles(room);
      void cluster
        .publishInbox(msg.replyTo, {
          t: "seat.result",
          reqId: msg.reqId,
          bound,
          released,
          angles,
        })
        .catch((error) => log("room_sync_failed", { code: errorCode(error) }));
      void cluster
        .publishRoom(companyId, roomId, {
          t: "room.seat_updated",
          userId: msg.userId,
          released,
          angles,
        })
        .catch((error) => log("room_sync_failed", { code: errorCode(error) }));
    }
  });

  return async () => {
    for (const ac of knocks.values()) ac.abort();
    knocks.clear();
    for (const { unlisten } of remotePhones.values()) unlisten();
    remotePhones.clear();
    await unsub();
  };
}

function seatAngles(room: RoomMeeting): Record<string, number> {
  const angles: Record<string, number> = {};
  for (const participant of room.participants()) {
    const angle = room.seats.angleOf(participant.user_id);
    if (angle !== null) angles[participant.user_id] = angle;
  }
  return angles;
}

/** Remote phone-side & HTTP `/join` proxy for a RoomMeeting hosted on another gateway task. */
export class RemoteRoom implements JoinedRoom {
  readonly companyId: string;
  readonly roomId: string;
  readonly roomName: string;
  readonly meetingId: string;
  readonly profile: Profile;
  readonly interpreterAllowed: boolean;
  readonly greetingOn: boolean;
  started = true;
  ended = false;
  onEnd: ((reason: string) => void) | null = null;
  onSeatUpdate: ((userId: string) => void) | null = null;
  private latestParticipants: Participant[] = [];
  private latestAngles = new Map<string, number>();
  private interpreting = false;

  readonly voice: JoinedRoom["voice"];
  readonly door: JoinedRoom["door"];
  readonly seats: JoinedRoom["seats"];
  private readonly cluster: GatewayCluster;
  private readonly log: Log;

  constructor(cluster: GatewayCluster, ref: RoomRef, log: Log) {
    this.cluster = cluster;
    this.log = log;
    this.companyId = ref.companyId;
    this.roomId = ref.roomId;
    this.roomName = ref.roomName;
    this.meetingId = ref.meetingId;
    this.profile = ref.profile;
    this.interpreterAllowed = ref.interpreterAllowed;
    this.greetingOn = ref.greetingOn;

    const remote = this;
    this.voice = {
      get on() {
        return remote.interpreting;
      },
      askedWord: (expression, language) => {
        void cluster
          .publishRoom(this.companyId, this.roomId, { t: "room.asked_word", expression, language })
          .catch((error) => this.log("room_sync_failed", { code: errorCode(error) }));
      },
    };

    this.door = {
      ask: async (user_id, waitMs, gone) => {
        const reqId = newId("dr");
        const reply = await cluster.roomRpc<Extract<InboxMessage, { t: "door.answer" }>>(
          this.companyId,
          this.roomId,
          reqId,
          (replyTo) => ({ t: "door.ask", reqId, replyTo, userId: user_id, waitMs }),
          waitMs + RPC_TIMEOUT_MS,
          gone,
          () => {
            void cluster
              .publishRoom(this.companyId, this.roomId, { t: "door.cancel", reqId })
              .catch(() => {});
          },
        );
        return reply?.answer ?? "not_admitted";
      },
    };

    this.seats = {
      angleOf: (user_id) => this.latestAngles.get(user_id) ?? null,
      claim: async (user_id, _now, sessionId = "") => {
        const reqId = newId("st");
        const reply = await cluster.roomRpc<Extract<InboxMessage, { t: "seat.result" }>>(
          this.companyId,
          this.roomId,
          reqId,
          (replyTo) => ({
            t: "seat.claim",
            reqId,
            replyTo,
            sessionId,
            userId: user_id,
          }),
        );
        if (!reply) return { bound: false, released: null };
        this.applyAngles(reply.angles);
        return { bound: reply.bound, released: reply.released };
      },
      release: (user_id) => {
        this.latestAngles.delete(user_id);
      },
    };
  }

  private applyAngles(angles: Record<string, number>): void {
    this.latestAngles = new Map(Object.entries(angles));
  }

  async listen(phone: Phone): Promise<() => void> {
    await this.cluster.ensureStarted();
    let active = true;
    const unsub = await this.cluster.subscribeRoom(this.companyId, this.roomId, (msg) => {
      if (!active) return;
      if (msg.t === "room.state") {
        this.latestParticipants = msg.participants;
        this.applyAngles(msg.angles);
        this.interpreting = msg.interpreting;
        phone.changed();
        return;
      }
      if (msg.t === "room.interpreting") {
        this.interpreting = msg.active;
        return;
      }
      if (msg.t === "room.seat_updated") {
        this.applyAngles(msg.angles);
        if (msg.released) this.onSeatUpdate?.(msg.released);
        return;
      }
      if (msg.t === "phone.own" && msg.sessionId === phone.session_id) {
        phone.own(withAgo(msg.heard));
        return;
      }
      if (msg.t === "phone.context" && msg.sessionId === phone.session_id) {
        phone.context(withAgo(msg.heard));
        return;
      }
      if (msg.t === "phone.translation" && msg.sessionId === phone.session_id) {
        phone.translation?.(msg.payload);
        return;
      }
      if (msg.t === "room.started") {
        this.interpreting = msg.interpreting;
        // The device reconnected on a gateway task: re-register this listening phone.
        const reqId = newId("rj");
        void this.cluster
          .publishRoom(this.companyId, this.roomId, {
            t: "phone.join",
            reqId,
            replyTo: this.cluster.instanceId,
            sessionId: phone.session_id,
            participant: phone.participant,
            invitees: [...phone.invitees],
            places: [...phone.places],
          })
          .catch((error) => this.log("room_sync_failed", { code: errorCode(error) }));
        return;
      }
      if (msg.t === "room.end") {
        this.ended = true;
        this.onEnd?.(msg.reason);
      }
    });

    const reqId = newId("rj");
    const joined = await this.cluster.roomRpc<Extract<InboxMessage, { t: "phone.joined" }>>(
      this.companyId,
      this.roomId,
      reqId,
      (replyTo) => ({
        t: "phone.join",
        reqId,
        replyTo,
        sessionId: phone.session_id,
        participant: phone.participant,
        invitees: [...phone.invitees],
        places: [...phone.places],
      }),
    );
    if (joined) {
      this.latestParticipants = joined.participants;
      this.applyAngles(joined.angles);
      this.interpreting = joined.interpreting;
    } else if (!this.latestParticipants.some((p) => p.user_id === phone.participant.user_id)) {
      this.latestParticipants = [...this.latestParticipants, phone.participant];
    }

    return () => {
      if (!active) return;
      active = false;
      void unsub().catch(() => {});
      void this.cluster
        .publishRoom(this.companyId, this.roomId, {
          t: "phone.leave",
          sessionId: phone.session_id,
          userId: phone.participant.user_id,
        })
        .catch(() => {});
    };
  }

  participants(): Participant[] {
    return this.latestParticipants;
  }
}

/** Restores the non-serializable `ago` stub when a `Heard` arrives over Pub/Sub JSON. */
export const withAgo = (heard: Heard): Heard =>
  typeof heard.ago === "function" ? heard : { ...heard, ago: () => undefined };

function safeJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
