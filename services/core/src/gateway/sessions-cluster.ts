// Cluster control-plane synchronization, room proxy hydration, and cross-gateway session lookup.
import type { AudioSource } from "@ignis/contracts";
import type { Identity } from "../auth.ts";
import type { Log } from "../log.ts";
import type { Scope } from "../storage/index.ts";
import {
  attachRoomHost,
  type ControlMessage,
  type GatewayCluster,
  type JoinedRoom,
  type RemoteRoom,
  type RoomRef,
  type SharedSession,
} from "./cluster.ts";
import { devLanguage } from "./devlanguage.ts";
import { SessionRecord, type SlowPathDeps } from "./record.ts";
import { RoomMeeting } from "./room.ts";
import {
  type Session,
  type SessionContext,
  STOPPED_SESSION_TTL_MS,
  UNCONNECTED_SESSION_TTL_MS,
} from "./session-types.ts";

export function roomRefOf(room: JoinedRoom): RoomRef {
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

export function toSharedSession(
  session: Session,
  owner: string | null,
  now: number,
): SharedSession {
  return {
    id: session.id,
    companyId: session.companyId,
    userId: session.userId,
    person: session.person,
    enrol: session.enrol,
    device: session.device,
    room: session.room ? roomRefOf(session.room) : null,
    meetingId: session.meetingId,
    owner,
    stoppedAt: session.stoppedAt,
    unconnectedSince: session.unconnectedSince,
    createdAt: now,
  };
}

export interface ClusterSessionsHost {
  all: Map<string, Session>;
  rooms: Map<string, Session>;
  roomHostUnsubs: Map<string, () => Promise<void>>;
  remoteRooms: Map<string, RemoteRoom>;
  context: SessionContext;
  slow: SlowPathDeps | undefined;
  localStop(session: Session, reason: string): void;
  localRevoke(companyId: string, userId: string): void;
  localDiscardEnrolments(companyId: string, userId: string): void;
  blank(id: string, companyId: string, userId: string, person: Session["person"]): Session;
}

/** Handles gateway cluster Pub/Sub control messages on this instance. */
export function handleClusterControl(
  cluster: GatewayCluster | undefined,
  host: ClusterSessionsHost,
  msg: ControlMessage,
): void {
  if (msg.t === "session.claim" && msg.session_id && msg.owner !== cluster?.instanceId) {
    const s = host.all.get(msg.session_id);
    if (!s) return;
    const conn = s.connection;
    s.connection = null;
    conn?.replace();
    host.all.delete(s.id);
    if (s.device && s.localRoom) {
      const key = `${s.localRoom.companyId} ${s.localRoom.roomId}`;
      if (host.rooms.get(key) === s) host.rooms.delete(key);
      const unsub = host.roomHostUnsubs.get(key);
      if (unsub) {
        host.roomHostUnsubs.delete(key);
        void unsub().catch(() => {});
      }
    }
    return;
  }
  if (msg.t === "session.stop" && msg.session_id) {
    const s = host.all.get(msg.session_id);
    if (s && s.stoppedAt === null) host.localStop(s, msg.reason ?? "user");
    return;
  }
  if (msg.t === "revoke" && msg.company_id && msg.user_id) {
    host.localRevoke(msg.company_id, msg.user_id);
    return;
  }
  if (msg.t === "discard_enrol" && msg.company_id && msg.user_id) {
    host.localDiscardEnrolments(msg.company_id, msg.user_id);
    return;
  }
  if (msg.t === "dev.say" && msg.session_id) {
    const s = host.all.get(msg.session_id);
    if (!s || s.stoppedAt !== null) return;
    const stream = s.connection?.fakeStream(msg.source);
    if (stream && (msg.source !== "mic" || msg.speaker_user_id === s.userId)) {
      stream.inject(msg.text, devLanguage(msg.text));
    }
  }
}

/** Attaches a newly started local RoomMeeting to cluster Pub/Sub and persists its state. */
export async function registerClusterRoomHost(
  cluster: GatewayCluster,
  roomHostUnsubs: Map<string, () => Promise<void>>,
  session: Session,
  room: RoomMeeting,
  log: Log,
): Promise<void> {
  const key = `${room.companyId} ${room.roomId}`;
  const prev = roomHostUnsubs.get(key);
  if (prev) await prev().catch(() => {});
  const unsub = await attachRoomHost(cluster, room, log);
  roomHostUnsubs.set(key, unsub);
  await cluster.saveRoom({
    owner: cluster.instanceId,
    deviceSessionId: session.id,
    room: roomRefOf(room),
    started: true,
    ended: false,
  });
  await cluster
    .publishRoom(room.companyId, room.roomId, {
      t: "room.started",
      deviceSessionId: session.id,
      interpreting: room.voice?.on === true,
    })
    .catch(() => {});
}

/** Returns or creates a cluster-backed RemoteRoom proxy for a phone session on a peer instance. */
export function acquireRemoteRoom(
  cluster: GatewayCluster | undefined,
  host: ClusterSessionsHost,
  ref: RoomRef,
): RemoteRoom {
  const key = `${ref.companyId} ${ref.roomId} ${ref.meetingId}`;
  let remote = host.remoteRooms.get(key);
  if (!remote && cluster) {
    remote = cluster.remoteRoom(ref, host.context.log);
    remote.onEnd = () => {
      for (const phone of host.all.values()) {
        if (phone.room === remote && !phone.device && phone.stoppedAt === null) {
          host.localStop(phone, "room_stopped");
        }
      }
      if (host.remoteRooms.get(key) === remote) host.remoteRooms.delete(key);
    };
    remote.onSeatUpdate = (userId) => {
      if (remote) host.context.seatState(remote, userId);
    };
    host.remoteRooms.set(key, remote);
  }
  if (!remote) throw new Error("remoteRoom called without cluster");
  return remote;
}

/** Materializes a local Session view from a SharedSession fetched from Valkey. */
export function hydrateSharedSession(
  cluster: GatewayCluster,
  host: ClusterSessionsHost,
  shared: SharedSession,
): Session {
  const scope: Scope = { company_id: shared.companyId, user_id: shared.userId };
  const ownedElsewhere = shared.owner !== null && shared.owner !== cluster.instanceId;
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
    room = acquireRemoteRoom(cluster, host, shared.room);
  }
  const session: Session = {
    ...host.blank(shared.id, shared.companyId, shared.userId, shared.person),
    stoppedAt: shared.stoppedAt,
    unconnectedSince: shared.unconnectedSince,
    prefetch:
      shared.enrol || shared.device || ownedElsewhere
        ? null
        : (host.context.grouping?.planner.prefetch(scope) ?? null),
    enrol: shared.enrol,
    device: shared.device,
    room,
    localRoom,
    meetingId: shared.meetingId,
    record:
      host.slow && !shared.enrol && !shared.device && !ownedElsewhere
        ? new SessionRecord(
            host.slow,
            host.context.log,
            scope,
            shared.id,
            () => session.person ?? shared.person,
          )
        : null,
  };
  if (localRoom) {
    localRoom.door.changed = () => session.connection?.knock();
    host.rooms.set(`${localRoom.companyId} ${localRoom.roomId}`, session);
  }
  if (!ownedElsewhere) host.all.set(session.id, session);
  return session;
}

/** Looks up a session stored in Valkey, enforcing expiry and company/user scoping. */
export async function findRemoteSession(
  cluster: GatewayCluster,
  host: ClusterSessionsHost,
  id: string,
  identity: Identity,
): Promise<Session | 403 | 404> {
  const shared = await cluster.getSession(id);
  if (!shared) return 404;
  const now = host.context.now();
  const stale =
    (shared.unconnectedSince !== null &&
      now - shared.unconnectedSince >= UNCONNECTED_SESSION_TTL_MS) ||
    (shared.stoppedAt !== null && now - shared.stoppedAt >= STOPPED_SESSION_TTL_MS);
  if (stale) {
    await cluster.deleteSession(shared);
    return 404;
  }
  if (shared.companyId !== identity.company_id) return 404;
  if (shared.userId !== identity.user_id) return 403;
  return hydrateSharedSession(cluster, host, shared);
}

/** Forwards a dev `/say` injection to the peer gateway instance owning `id`. */
export async function forwardRemoteDevSay(
  cluster: GatewayCluster,
  id: string,
  text: string,
  source: AudioSource,
  speaker_user_id: string,
): Promise<boolean> {
  const shared = await cluster.getSession(id);
  if (
    !shared ||
    shared.stoppedAt !== null ||
    !shared.owner ||
    shared.owner === cluster.instanceId
  ) {
    return false;
  }
  await cluster.publishControl({ t: "dev.say", session_id: id, text, source, speaker_user_id });
  return true;
}
