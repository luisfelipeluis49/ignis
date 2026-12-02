// Meeting and practice audio capture pipeline setup, planner join, listener meter, and pack updates.
import type {
  AudioSource,
  Card,
  ClientInfo,
  Profile,
  ServerEvent,
  SessionMode,
  SessionStatus,
} from "@ignis/contracts";
import { errorCode } from "../log.ts";
import { withOnIgnis } from "../memory/pack.ts";
import { keepsText } from "./client.ts";
import { joinRoomCapture, type RoomCaptureCallbacks } from "./connection-room.ts";
import { recogniseCallAudio } from "./connection-voice.ts";
import { FastPath, type Heard } from "./fastpath.ts";
import { ListenerMeter } from "./listener.ts";
import { loud } from "./meetings.ts";
import { languagePair, sessionPack } from "./participants.ts";
import type { Plan } from "./planner.ts";
import {
  type Capture,
  isSystemCapped,
  type Session,
  type SessionContext,
} from "./session-types.ts";
import { Source } from "./source.ts";
import type { SpokenWords } from "./spoken.ts";

export interface CaptureHost extends RoomCaptureCallbacks {
  spokenWords(speech: NonNullable<SessionContext["speech"]>): SpokenWords;
  capSystemAudio(capture: Capture): void;
  seat(): void;
}

/**
 * A colleague's sentence, heard on their own mic instead of this person's system audio: other
 * people's speech to the fast path and the record, and never a line of this panel (D-038).
 */
export function forwardColleagueSentence(
  session: Session,
  context: SessionContext,
  capture: Capture,
  heard: Heard,
): void {
  const theirs: Heard = {
    ...heard,
    source: "system",
    line: { ...heard.line, speaker: { user_id: null, label: "Colleague" } },
  };
  try {
    session.record?.heard(theirs);
    capture.fast?.hear(theirs);
  } catch (error) {
    context.log("fastpath_failed", { session_id: session.id, code: errorCode(error) });
  }
}

/** Emits a `session.state` server event summarizing the current capture mode and participants. */
export function emitSessionState(
  session: Session,
  emit: (event: Pick<ServerEvent, "type" | "payload">) => void,
  status: SessionStatus,
  capture: Capture,
): void {
  emit({
    type: "session.state",
    payload: {
      status,
      mode: capture.mode,
      profile: capture.profile,
      meeting_id: session.room?.meetingId ?? capture.plan?.meeting?.meeting_id ?? null,
      participants: capture.pack.participants.map(({ user_id, display_name, on_ignis }) => ({
        user_id,
        display_name,
        on_ignis,
      })),
    },
  });
}

/** Updates the active context pack when room or grouped meeting membership changes. */
export function repackCapture(session: Session, context: SessionContext, capture: Capture): void {
  const { room, userId, companyId, id } = session;
  if (room) {
    const joined = new Map(room.participants().map((p) => [p.user_id, p]));
    const known = capture.base.participants;
    const participants = [
      ...known.map((p) => ({ ...p, on_ignis: p.user_id === userId || joined.has(p.user_id) })),
      ...[...joined.values()].filter((p) => !known.some((k) => k.user_id === p.user_id)),
    ];
    capture.pack = { ...capture.base, participants };
  } else {
    if (!capture.plan) return;
    const on = capture.member?.users() ?? new Set([userId]);
    capture.listener?.share(on.size);
    capture.pack = withOnIgnis(capture.plan.pack, on);
  }
  capture.fast?.repack(capture.pack);
  if (!capture.plan) return;
  const { keyterms, cards, pack } = { ...capture.plan, pack: capture.pack };
  context.grouping?.packs
    ?.save(companyId, id, { pack, keyterms, cards })
    .catch((error) => context.log("pack_unsaved", { session_id: id, code: errorCode(error) }));
}

/** Attaches listener-help time metering when enabled and call audio is present (F4, D-042). */
function attachListenerHelp(
  session: Session,
  context: SessionContext,
  capture: Capture,
  plan: Plan,
): void {
  const { fast } = capture;
  const { usage, now, log } = context;
  if (!plan.listener.enabled || !fast || !usage || !capture.sources.has("system")) return;
  const { companyId, userId, id } = session;
  const repo = usage({ company_id: companyId, user_id: userId });
  const meeting_id = session.meetingId ?? id;
  const meter = new ListenerMeter({
    leftSeconds: plan.listener.leftSeconds,
    sharedBy: capture.member?.users().size ?? 1,
    now,
    save: (seconds) => {
      repo
        .addListenerTime({ meeting_id, seconds, sharedBy: 1 })
        .catch((error) => log("listener_unrecorded", { session_id: id, code: errorCode(error) }));
    },
  });
  capture.listener = meter;
  fast.listen(() => meter.left());
}

/** Joins the session to its room or grouped calendar meeting once the planner resolves. */
async function joinCaptureMeeting(
  session: Session,
  context: SessionContext,
  capture: Capture,
  host: CaptureHost,
): Promise<void> {
  const { plan } = capture;
  const { room } = session;
  capture.base = plan?.pack ?? capture.base;
  if (!plan) {
    session.record?.joined(session.meetingId, []);
    if (room) await joinRoomCapture(session, context, capture, room, host);
    return;
  }
  const { companyId, userId, person } = session;
  const { meeting } = plan;
  session.meetingId = meeting?.meeting_id ?? session.meetingId;
  if (session.meetingId) {
    context.trackMeeting?.(session, session.meetingId);
    context.syncSession?.(session);
  }
  session.record?.joined(session.meetingId, plan.terms);
  if (room) {
    await joinRoomCapture(session, context, capture, room, host);
    return;
  }
  if (meeting) {
    capture.member =
      (await context.grouping?.meetings.join({
        company_id: companyId,
        key: meeting.key,
        meeting_id: session.meetingId,
        user_id: userId,
        email: person.email?.toLowerCase() ?? "",
        invitees: meeting.invitees,
        changed: () => {
          if (!host.isCurrent(capture)) return;
          host.repack(capture);
          host.sendState("active", capture);
        },
        colleague: (heard) => {
          if (host.isCurrent(capture)) host.colleague(capture, heard);
        },
      })) ?? null;
  }
  host.repack(capture);
  attachListenerHelp(session, context, capture, plan);
}

/**
 * Starts the meeting or practice capture pipeline, opening declared ASR sources while enforcing
 * monthly listener-help caps at the system-audio boundary.
 */
export async function startCapturePipeline(
  session: Session,
  context: SessionContext,
  host: CaptureHost,
  options: {
    mode: SessionMode;
    profile: Profile;
    names: Set<AudioSource>;
    client: ClientInfo;
    hint: string | null;
  },
): Promise<void> {
  const { mode, profile, names, client, hint } = options;
  const { asr, systemAsr, log, now, cards } = context;
  const sources = new Map<AudioSource, Source>();
  const { companyId, id, userId, shown, person } = session;
  session.record?.client(client);
  const planner = mode === "meeting" ? context.grouping?.planner : undefined;
  const planned: Promise<Plan | null> = planner
    ? planner.plan({
        company_id: companyId,
        user_id: userId,
        session_id: id,
        person,
        profile,
        hint,
        prefetch: session.prefetch,
        meeting_id: session.meetingId,
      })
    : Promise.resolve(null);
  const keyterms = planned.then((plan) => plan?.keyterms ?? ["Ignis"]);
  const pack = sessionPack(companyId, id, person, cards.terms);
  // A boardroom says nothing aloud (6.2); a phone in a room gets private cards.
  const quiet = session.room || (client.kind === "room" && profile === "boardroom");
  const spoken =
    mode === "meeting" && !quiet && context.speech ? host.spokenWords(context.speech) : null;
  const fast =
    mode === "practice"
      ? null
      : new FastPath({
          ...cards,
          sessionId: id,
          userId,
          profile,
          pack,
          emit: (event: Pick<ServerEvent, "type" | "payload">) => {
            host.emit(event);
            if (event.type !== "card.shown") return;
            const { kind, expression, language } = event.payload as Card;
            if (kind !== "asked_answer" || !expression) return;
            spoken?.say(expression, language);
            session.room?.voice?.askedWord(expression, language);
          },
          interpreting: () => session.room?.voice?.on === true,
          shown,
          listened: session.listened,
          recorded: (intervention) => session.record?.intervention(intervention),
        });
  const capture: Capture = {
    mode,
    profile,
    sources,
    ready: false,
    fast,
    spoken,
    pack,
    base: pack,
    plan: null,
    member: null,
    listener: null,
    leaveRoom: null,
    systemCapped: false,
  };
  let unavailable = false;
  const matched =
    context.voice !== undefined && mode === "meeting" && !session.room && keepsText(client);
  const pair = languagePair(person.native_language, person.learning_language);
  for (const name of [...names].sort()) {
    const source = new Source({
      ...(planner ? { keyterms } : {}),
      audio: (pcm, receivedAt) => {
        if (name === "system") return capture.member?.covered(receivedAt) === true;
        if (name === "mic" && pcm.some(loud)) capture.member?.speaking(receivedAt);
        return false;
      },
      sessionId: id,
      userId,
      source: name,
      languagePair: pair,
      asr: name === "system" ? systemAsr : asr,
      log,
      now,
      keep: matched && name === "system",
      line: (payload) => {
        if (host.isCurrent(capture)) host.emit({ type: "transcript.line", payload });
      },
      heard: (heard) => {
        if (!host.isCurrent(capture)) return;
        session.record?.heard(heard);
        if (name === "system") session.record?.otherSpoke(heard);
        const helped = capture.fast?.hear(heard) === true;
        if (matched && name === "system" && heard.line.final) {
          void recogniseCallAudio(session, context, capture, heard);
        }
        if (name === "mic" && heard.line.final) {
          capture.member?.said(helped ? { ...heard, helped } : heard);
        }
      },
      unavailable: () => {
        if (!host.isCurrent(capture) || unavailable) return;
        unavailable = true;
        host.error("asr_unavailable", "speech recognition is not available");
      },
    });
    sources.set(name, source);
  }
  host.setCapture(capture);
  host.clearReported();
  try {
    await Promise.all(
      [...sources.entries()].map(async ([name, source]) => {
        if (name === "system") {
          const plan = await planned;
          if (!host.isCurrent(capture)) return;
          capture.plan = plan;
          if (isSystemCapped(plan)) {
            host.capSystemAudio(capture);
            return;
          }
        }
        await source.open();
      }),
    );
    if (planner && !capture.plan) capture.plan = await planned;
  } catch (error) {
    if (!host.isCurrent(capture)) return;
    host.endCapture();
    log("asr_open_failed", { session_id: id, code: errorCode(error) });
    return host.error("asr_unavailable", "speech recognition is not available");
  }
  if (!host.isCurrent(capture)) return;
  capture.ready = true;
  session.record?.begin(mode);
  await joinCaptureMeeting(session, context, capture, host);
  if (!host.isCurrent(capture)) return;
  session.startedAt ??= now();
  log("session_started", { session_id: id, count: sources.size });
  host.sendState("active" as SessionStatus, capture);
  if (session.room?.seats.angleOf(userId) != null) host.seat();
  for (const source of sources.values()) source.flush();
}
