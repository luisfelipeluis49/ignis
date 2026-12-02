// Room device capture and phone-in-room helpers extracted from Connection (AGENTS.md 6.2, D-060).
import type { AudioSource, ServerEvent, SessionStatus } from "@ignis/contracts";
import { errorCode } from "../log.ts";
import type { JoinedRoom } from "./cluster.ts";
import { recogniseRoomAudio } from "./connection-voice.ts";
import type { Heard } from "./fastpath.ts";
import { roomPack } from "./participants.ts";
import type { RoomMeeting } from "./room.ts";
import { RoomVoice } from "./roomvoice.ts";
import type { Capture, Session, SessionContext } from "./session-types.ts";
import { Source } from "./source.ts";

export interface RoomCaptureCallbacks {
  setCapture(capture: Capture): void;
  isCurrent(capture: Capture): boolean;
  clearReported(): void;
  endCapture(): void;
  emit(event: Pick<ServerEvent, "type" | "payload">): void;
  error(code: string, message: string): void;
  sendAudio(packet: Uint8Array): void;
  stop(reason: string): void;
  sendState(status: SessionStatus, capture: Capture): void;
  knock(): void;
  colleague(capture: Capture, heard: Heard): void;
  repack(capture: Capture): void;
}

/** The room device: one source, no fast path, no record, and nothing it hears goes back. */
export async function startDeviceCapture(
  session: Session,
  context: SessionContext,
  room: RoomMeeting,
  callbacks: RoomCaptureCallbacks,
): Promise<void> {
  const { systemAsr, log, now } = context;
  const { companyId, id, userId } = session;
  const empty = roomPack(companyId, id);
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
    keep: context.voice !== undefined,
    // Never to this socket: a room shows no private line (6.2).
    line: () => {},
    heard: (heard) => {
      if (callbacks.isCurrent(capture)) room.heard(heard);
    },
    unavailable: () => {
      if (!callbacks.isCurrent(capture) || unavailable) return;
      unavailable = true;
      callbacks.error("asr_unavailable", "speech recognition is not available");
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
    model: context.cards.model,
    speech: context.speech,
    emit: (event) => callbacks.emit(event),
    onInterpreting: (active) => context.notifyInterpreting?.(room, active),
    toRequester: (user_id, payload) => room.translation(user_id, payload),
    frame: (packet) => callbacks.sendAudio(packet),
    // After the sentence has been dealt with: stopping takes the room apart.
    stopRoom: () =>
      queueMicrotask(() => {
        if (!callbacks.isCurrent(capture)) return;
        log("session_stopped", { session_id: id });
        callbacks.stop("spoken");
      }),
    log,
  });
  room.voice = voice;
  if (context.voice) room.recognise = (heard) => recogniseRoomAudio(session, context, room, heard);
  callbacks.setCapture(capture);
  callbacks.clearReported();
  try {
    await source.open();
  } catch (error) {
    if (!callbacks.isCurrent(capture)) return;
    callbacks.endCapture();
    log("asr_open_failed", { session_id: id, code: errorCode(error) });
    return callbacks.error("asr_unavailable", "speech recognition is not available");
  }
  if (!callbacks.isCurrent(capture)) return;
  capture.ready = true;
  room.started = true;
  await context.startDeviceRoom?.(session, room);
  if (!callbacks.isCurrent(capture)) return;
  session.startedAt ??= now();
  log("session_started", { session_id: id, count: 1 });
  callbacks.sendState("active", capture);
  // Phones that asked while the device was away.
  if (room.door.count) callbacks.knock();
  if (room.greetingOn && !room.greeted) {
    room.greeted = true;
    voice.greet();
  }
  source.flush();
}

/** A phone in a room: its seat's words come from the room device, not from a source here. */
export async function joinRoomCapture(
  session: Session,
  context: SessionContext,
  capture: Capture,
  room: JoinedRoom,
  callbacks: Pick<
    RoomCaptureCallbacks,
    "isCurrent" | "emit" | "colleague" | "repack" | "sendState"
  >,
): Promise<void> {
  const { userId, person, id } = session;
  const { display_name, native_language, learning_language } = person;
  const current = () => callbacks.isCurrent(capture);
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
      callbacks.emit({ type: "transcript.line", payload: heard.line });
      try {
        session.record?.heard(heard);
        if (!heard.command) capture.fast?.hear(heard);
      } catch (error) {
        // A fault here must not reach the room's capture.
        context.log("fastpath_failed", { session_id: id, code: errorCode(error) });
      }
    },
    context: (heard) => {
      if (current() && !heard.command) callbacks.colleague(capture, heard);
    },
    translation: (payload) => {
      if (current()) callbacks.emit({ type: "translation", payload });
    },
    changed: () => {
      if (!current()) return;
      callbacks.repack(capture);
      callbacks.sendState("active", capture);
    },
  });
  callbacks.repack(capture);
}
