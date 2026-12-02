// Room host registration and remote phone/HTTP proxy over the cluster room bus (D-048).
import type { Profile } from "@ignis/contracts";
import type { Participant } from "../intelligence/types.ts";
import { errorCode, type Log } from "../log.ts";
import type {
  GatewayCluster,
  InboxMessage,
  JoinedRoom,
  RoomBusMessage,
  RoomRef,
} from "./cluster.ts";
import type { Heard } from "./fastpath.ts";
import { newId } from "./ids.ts";
import type { Phone, RoomMeeting } from "./room.ts";

const RPC_TIMEOUT_MS = 3000;

function seatAngles(room: RoomMeeting): Record<string, number> {
  const angles: Record<string, number> = {};
  for (const participant of room.participants()) {
    const angle = room.seats.angleOf(participant.user_id);
    if (angle !== null) angles[participant.user_id] = angle;
  }
  return angles;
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
