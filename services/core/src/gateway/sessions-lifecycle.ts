// Session creation, termination, room shutdown, and graceful gateway drain helpers (AGENTS.md 13.1).
import type { Identity } from "../auth.ts";
import { errorCode } from "../log.ts";
import type { DeviceRepository } from "../storage/index.ts";
import type { GatewayCluster, JoinedRoom, SharedSession } from "./cluster.ts";
import { newId } from "./ids.ts";
import type { Person } from "./participants.ts";
import { SessionRecord, type SlowPathDeps } from "./record.ts";
import { RoomMeeting } from "./room.ts";
import {
  MAX_LIVE_SESSIONS_PER_USER,
  MAX_STOPPED_SESSIONS_PER_USER,
  type Session,
  type SessionContext,
  UNCONNECTED_SESSION_TTL_MS,
  withTimeout,
} from "./session-types.ts";
import { roomRefOf, toSharedSession } from "./sessions-cluster.ts";

export interface LifecycleHost {
  all: Map<string, Session>;
  rooms: Map<string, Session>;
  roomHostUnsubs: Map<string, () => Promise<void>>;
  cluster: GatewayCluster | undefined;
  slow: SlowPathDeps | undefined;
  devices: DeviceRepository | undefined;
  context: SessionContext;
  syncSessionRecord(session: Session): void;
  localStop(session: Session, reason: string): void;
  stop(session: Session, reason: string): Promise<void>;
  evict(session: Session): void;
  sweep(): void;
  blank(id: string, companyId: string, userId: string, person: Person): Session;
}

/** Creates a room device session and terminates any active meeting session in that room. */
export async function createRoomSession(
  host: LifecycleHost,
  device_id: string,
  id: string,
  room: RoomMeeting,
): Promise<Session> {
  host.sweep();
  const key = `${room.companyId} ${room.roomId}`;
  const before = host.rooms.get(key);
  if (before) {
    const { connection } = before;
    await host.stop(before, "replaced");
    connection?.expire();
  } else if (host.cluster) {
    const prev = await host.cluster.getRoom(room.companyId, room.roomId);
    if (prev && prev.deviceSessionId !== id && !prev.ended) {
      const prevSess = await host.cluster.getSession(prev.deviceSessionId);
      if (prevSess && prevSess.stoppedAt === null) {
        prevSess.stoppedAt = host.context.now();
        await host.cluster.saveSession(prevSess);
      }
      await host.cluster.publishControl({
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
    ...host.blank(id, room.companyId, device_id, person),
    device: true,
    room,
    localRoom: room,
    meetingId: room.meetingId,
  };
  room.door.changed = () => session.connection?.knock();
  host.all.set(id, session);
  host.rooms.set(key, session);
  if (host.cluster) {
    await host.cluster.saveRoom({
      owner: host.cluster.instanceId,
      deviceSessionId: id,
      room: roomRefOf(room),
      started: false,
      ended: false,
    });
    await host.cluster.saveSession(toSharedSession(session, null, host.context.now()));
  }
  return session;
}

/** Creates a participant session when the user is under MAX_LIVE_SESSIONS_PER_USER. */
export async function createParticipantSession(
  host: LifecycleHost,
  identity: Identity,
  person: Person,
  room: JoinedRoom | null,
  enrol: boolean,
): Promise<Session | null> {
  host.sweep();
  const own = [...host.all.values()].filter(
    (s) => s.companyId === identity.company_id && s.userId === identity.user_id,
  );
  const stopped = own
    .filter((s) => s.stoppedAt !== null)
    .sort((a, b) => (a.stoppedAt ?? 0) - (b.stoppedAt ?? 0));
  for (const old of stopped.slice(0, -MAX_STOPPED_SESSIONS_PER_USER)) host.evict(old);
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
  if (host.cluster) {
    const liveCluster = await host.cluster.liveUserSessions(
      identity.company_id,
      identity.user_id,
      host.context.now(),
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
    ...host.blank(id, identity.company_id, identity.user_id, person),
    prefetch: enrol ? null : (host.context.grouping?.planner.prefetch(scope) ?? null),
    enrol,
    room,
    localRoom,
    meetingId: room?.meetingId ?? null,
    record:
      host.slow && !enrol
        ? new SessionRecord(host.slow, host.context.log, scope, id, () => session.person)
        : null,
  };
  host.all.set(session.id, session);
  if (host.cluster) {
    await host.cluster.saveSession(toSharedSession(session, null, host.context.now()));
    if (session.meetingId && !enrol) {
      await host.cluster.trackMeetingSession(session.companyId, session.meetingId, session.id);
    }
  }
  for (const old of earlier) {
    const { connection } = old;
    await host.stop(old, "replaced");
    connection?.expire();
  }
  if (host.cluster) {
    for (const old of remoteEarlier) {
      old.stoppedAt = host.context.now();
      await host.cluster.saveSession(old);
      await host.cluster.publishControl({
        t: "session.stop",
        session_id: old.id,
        reason: "replaced",
      });
    }
  }
  return session;
}

function leaveSeat(all: Map<string, Session>, { room, userId }: Session): void {
  if (!room) return;
  for (const s of all.values())
    if (s.room === room && s.userId === userId && s.stoppedAt === null) return;
  room.seats.release(userId);
}

/** Ends a room device session and every phone attached to its room meeting, once. */
export function endRoomSession(host: LifecycleHost, session: Session, reason: string): void {
  const room = session.localRoom;
  if (!room || room.ended) return;
  room.ended = true;
  room.door.close();
  const key = `${room.companyId} ${room.roomId}`;
  if (host.rooms.get(key) === session) host.rooms.delete(key);
  const hostUnsub = host.roomHostUnsubs.get(key);
  if (hostUnsub) {
    host.roomHostUnsubs.delete(key);
    void hostUnsub().catch(() => {});
  }
  for (const phone of host.all.values()) {
    if (phone.room === room && !phone.device && phone.stoppedAt === null) {
      host.localStop(phone, "room_stopped");
    }
  }
  if (host.cluster) {
    void host.cluster
      .saveRoom({
        owner: host.cluster.instanceId,
        deviceSessionId: session.id,
        room: roomRefOf(room),
        started: room.started,
        ended: true,
      })
      .catch(() => {});
    void host.cluster
      .publishRoom(room.companyId, room.roomId, { t: "room.end", reason: "room_stopped" })
      .catch(() => {});
  }
  host.devices?.endSession(room.companyId, session.id, reason).catch((error) => {
    host.context.log("meeting_unrecorded", { session_id: session.id, code: errorCode(error) });
  });
}

/** Finalizes a stopped participant or device session and closes its meeting if none remain open. */
export function endSessionLifecycle(host: LifecycleHost, session: Session, reason: string): void {
  session.stoppedAt ??= host.context.now();
  host.syncSessionRecord(session);
  if (session.device) {
    endRoomSession(host, session, reason);
    return;
  }
  leaveSeat(host.all, session);
  const written = session.record?.finish(reason);
  const { companyId, userId, meetingId, id } = session;
  if (!meetingId || !host.slow) return;
  // Always remove this session from the cluster's meeting set so stale entries never prevent the
  // final stop from closing the meeting row.
  const checkCluster = host.cluster
    ? host.cluster.untrackMeetingSession(companyId, meetingId, id).catch(() => 0)
    : Promise.resolve(0);
  const openLocally = [...host.all.values()].some(
    (s) => s.companyId === companyId && s.meetingId === meetingId && s.stoppedAt === null,
  );
  if (openLocally) {
    void checkCluster;
    return;
  }
  const repo = host.slow.storage.forCompany({ company_id: companyId, user_id: userId });
  void Promise.all([written ?? Promise.resolve(), checkCluster])
    .then(([, remaining]) => {
      if (remaining > 0) return;
      return repo.endMeeting(meetingId);
    })
    .catch((error) =>
      host.context.log("meeting_unrecorded", { session_id: id, code: errorCode(error) }),
    );
}

/** Drains all open sessions and shuts down cluster transport within a bounded timeout. */
export async function drainAllSessions(host: LifecycleHost, timeoutMs: number): Promise<void> {
  const open = [...host.all.values()];
  const activeMeetings: {
    companyId: string;
    userId: string;
    meetingId: string;
    sessionId: string;
  }[] = [];
  for (const session of open) {
    if (session.stoppedAt === null) {
      session.stoppedAt = host.context.now();
      host.syncSessionRecord(session);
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
    ...[...host.rooms.values()].map((session) =>
      host.devices?.endSession(session.companyId, session.id, "shutdown").catch((error) =>
        host.context.log("meeting_unrecorded", {
          session_id: session.id,
          code: errorCode(error),
        }),
      ),
    ),
    ...[...host.roomHostUnsubs.values()].map((unsub) => unsub().catch(() => {})),
  ]).then(async () => {
    if (!host.slow || activeMeetings.length === 0) return;
    await Promise.allSettled(
      activeMeetings.map(async ({ companyId, userId, meetingId, sessionId }) => {
        const remaining = host.cluster
          ? await host.cluster.untrackMeetingSession(companyId, meetingId, sessionId).catch(() => 0)
          : 0;
        if (remaining > 0) return;
        const repo = host.slow?.storage.forCompany({ company_id: companyId, user_id: userId });
        await repo?.endMeeting(meetingId).catch((error) =>
          host.context.log("meeting_unrecorded", {
            session_id: sessionId,
            code: errorCode(error),
          }),
        );
      }),
    );
  });
  const timedOut = await withTimeout(drain, timeoutMs);
  if (timedOut) {
    host.context.log("shutdown_drain_timeout", { count: open.length, ms: timeoutMs });
  }
  host.roomHostUnsubs.clear();
  if (host.cluster) {
    await withTimeout(
      host.cluster.shutdown().catch((error) => {
        host.context.log("cluster_failed", { code: errorCode(error) });
      }),
      timeoutMs,
    );
  }
}
