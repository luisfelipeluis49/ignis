// Sessions registry and stream lifecycle coordination (AGENTS.md 13.1, 13.2).
// Live state coordinates across gateway tasks via Valkey (cluster.ts). Audio goes from the socket
// to the recogniser (source.ts) and is never kept, logged or written anywhere.
import type { AudioSource } from "@ignis/contracts";
import type { AsrAdapter } from "../asr/types.ts";
import type { Identity } from "../auth.ts";
import { errorCode, type Log } from "../log.ts";
import type { DeviceRepository } from "../storage/index.ts";
import type { AskedWordAudio } from "../tts/cache.ts";
import type { Voice } from "../voice/index.ts";
import type { Notification } from "../workers/queue.ts";
import type { GatewayCluster, JoinedRoom, RemoteRoom } from "./cluster.ts";
import { Connection } from "./connection.ts";
import { newListened } from "./listener.ts";
import type { Person } from "./participants.ts";
import type { SlowPathDeps } from "./record.ts";
import { RoomMeeting } from "./room.ts";
import {
  type CardOptions,
  DEFAULT_LIMITS,
  defaultCards,
  expired,
  type FrameCounters,
  type MeetingOptions,
  SESSION_RENEW_MS,
  type Session,
  type SessionContext,
  type SessionLimits,
  SHUTDOWN_DRAIN_TIMEOUT_MS,
  type Socket,
} from "./session-types.ts";
import {
  acquireRemoteRoom,
  type ClusterSessionsHost,
  findRemoteSession,
  forwardRemoteDevSay,
  handleClusterControl,
  registerClusterRoomHost,
  toSharedSession,
} from "./sessions-cluster.ts";
import {
  createParticipantSession,
  createRoomSession,
  drainAllSessions,
  endSessionLifecycle,
  type LifecycleHost,
} from "./sessions-lifecycle.ts";

export { Connection } from "./connection.ts";
export {
  type CardOptions,
  DEFAULT_LIMITS,
  type FrameCounters,
  MAX_LIVE_SESSIONS_PER_USER,
  MAX_STOPPED_SESSIONS_PER_USER,
  type MeetingOptions,
  notServedYet,
  SESSION_RENEW_MS,
  SESSION_SWEEP_MS,
  type Session,
  type SessionLimits,
  SHUTDOWN_DRAIN_TIMEOUT_MS,
  type Socket,
  STOPPED_SESSION_TTL_MS,
  UNCONNECTED_SESSION_TTL_MS,
} from "./session-types.ts";

/** Tracks all active, reconnecting, and recently stopped sessions on this gateway instance. */
export class Sessions {
  private readonly all = new Map<string, Session>();
  /** Which session keeps a recognised person's lines, by company, meeting and person. */
  private readonly keepers = new Map<string, Session>();
  readonly frames: FrameCounters = { accepted: 0, rejected: 0 };
  private readonly context: SessionContext;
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
      ended: (session, reason) => endSessionLifecycle(this.lifecycleHost(), session, reason),
      seatState: (room, user_id) => {
        for (const s of this.all.values()) {
          if (
            s.room &&
            s.room.companyId === room.companyId &&
            s.room.roomId === room.roomId &&
            !s.device &&
            s.userId === user_id
          ) {
            s.connection?.seat();
          }
        }
      },
      syncSession: (session) => this.syncSessionRecord(session),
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
      this.ctrlUnsub = cluster.onControl((msg) =>
        handleClusterControl(this.cluster, this.clusterHost(), msg),
      );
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

  private lifecycleHost(): LifecycleHost {
    return {
      all: this.all,
      rooms: this.rooms,
      roomHostUnsubs: this.roomHostUnsubs,
      cluster: this.cluster,
      slow: this.slow,
      devices: this.devices,
      context: this.context,
      syncSessionRecord: (s) => this.syncSessionRecord(s),
      localStop: (s, r) => this.localStop(s, r),
      stop: (s, r) => this.stop(s, r),
      evict: (s) => this.evict(s),
      sweep: () => this.sweep(),
      blank: (id, c, u, p) => this.blank(id, c, u, p),
    };
  }

  private clusterHost(): ClusterSessionsHost {
    return {
      all: this.all,
      rooms: this.rooms,
      roomHostUnsubs: this.roomHostUnsubs,
      remoteRooms: this.remoteRooms,
      context: this.context,
      slow: this.slow,
      localStop: (s, r) => this.localStop(s, r),
      localRevoke: (c, u) => this.localRevoke(c, u),
      localDiscardEnrolments: (c, u) => this.localDiscardEnrolments(c, u),
      blank: (id, c, u, p) => this.blank(id, c, u, p),
    };
  }

  private syncSessionRecord(session: Session): void {
    if (!this.cluster) return;
    const now = this.context.now();
    session.lastSyncedAt = now;
    const owner = session.connection ? this.cluster.instanceId : null;
    void this.cluster.saveSession(toSharedSession(session, owner, now)).catch(() => {});
  }

  private async onDeviceRoomStarted(session: Session, room: RoomMeeting): Promise<void> {
    if (!this.cluster) return;
    await this.readyPromise;
    await registerClusterRoomHost(
      this.cluster,
      this.roomHostUnsubs,
      session,
      room,
      this.context.log,
    );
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

  /** The room's current meeting, once its device has started. */
  async roomMeeting(companyId: string, roomId: string): Promise<JoinedRoom | null> {
    const local = this.rooms.get(`${companyId} ${roomId}`)?.localRoom;
    if (local) return local.started && !local.ended ? local : null;
    if (!this.cluster) return null;
    await this.readyPromise;
    const record = await this.cluster.getRoom(companyId, roomId);
    if (!record?.started || record.ended) return null;
    return acquireRemoteRoom(this.cluster, this.clusterHost(), record.room);
  }

  /** A device's session and its new meeting. It ends the room's meeting before, if any. */
  async createRoom(device_id: string, id: string, room: RoomMeeting): Promise<Session> {
    await this.readyPromise;
    return createRoomSession(this.lifecycleHost(), device_id, id, room);
  }

  private blank(id: string, companyId: string, userId: string, person: Person): Session {
    const now = this.context.now();
    return {
      id,
      companyId,
      userId,
      person,
      stoppedAt: null,
      unconnectedSince: now,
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
      lastSyncedAt: now,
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
    return createParticipantSession(this.lifecycleHost(), identity, person, room, enrol);
  }

  /** 404 outside the company (its existence is not revealed), 403 for a colleague's session. */
  async find(id: string, identity: Identity): Promise<Session | 403 | 404> {
    const session = this.all.get(id);
    if (!session && this.cluster) {
      await this.readyPromise;
      return findRemoteSession(this.cluster, this.clusterHost(), id, identity);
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
    endSessionLifecycle(this.lifecycleHost(), session, "expired");
    if (this.cluster) void this.cluster.deleteSession(session).catch(() => {});
    this.context.log("session_evicted", { session_id: session.id });
  }

  /** One socket per session: a new one replaces the old one, which stops capturing. */
  attach(session: Session, socket: Socket): Connection {
    if (!this.all.has(session.id)) {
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
    else endSessionLifecycle(this.lifecycleHost(), session, reason);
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
    return forwardRemoteDevSay(this.cluster, id, text, source, speaker_user_id);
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
    await drainAllSessions(this.lifecycleHost(), timeoutMs);
  }
}
