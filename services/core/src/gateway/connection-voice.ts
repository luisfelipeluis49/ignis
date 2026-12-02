// Voiceprint speaker matching helpers for desktop call audio and meeting room audio (D-056, D-065).
import { errorCode } from "../log.ts";
import { endedAt, type Heard } from "./fastpath.ts";
import type { RoomMeeting } from "./room.ts";
import { type Capture, oneVoice, type Session, type SessionContext } from "./session-types.ts";

async function markVoiceMatch(
  context: SessionContext,
  scope: { company_id: string; user_id: string },
  user_id: string,
  heard: Heard,
  session_id: string,
): Promise<boolean> {
  const { segment_id } = heard.line;
  const line = { user_id, segment_id, session_id, ended_at: endedAt(heard) };
  return (await context.voice?.mark(scope, line)) === true;
}

/** Hands a recognised person's sentence on to be stored as theirs (D-015, D-056). */
function keepVoiceSentence(
  session: Session,
  context: SessionContext,
  user_id: string,
  heard: Heard,
  source: "system" | "room",
  meeting_id: string,
): void {
  const { companyId: company_id, id: session_id } = session;
  const { line, words } = heard;
  const ended_at = endedAt(heard);
  const first = words[0];
  const last = words.at(-1);
  context.publish?.({
    scope: { company_id, user_id },
    session_id,
    type: "sentence",
    sentence: {
      segment_id: line.segment_id,
      source,
      user_id,
      text: line.text,
      language: line.language,
      ended_at,
      started_at: ended_at - (first && last ? Math.max(0, last.endMs - first.startMs) : 0),
      asr_confidence: words.length
        ? words.reduce((sum, word) => sum + word.confidence, 0) / words.length
        : null,
      meeting_id,
      mode: "meeting",
      recognised: true,
      ...(heard.unrecognised ? { unrecognised_command: true } : {}),
    },
  });
  context.log("voice_matched", { session_id, count: 1 });
}

/**
 * A sentence of the call (D-056): when it is a consenting invitee's voice, it is kept for that
 * person and for nobody else. No card, no word, nothing on this socket.
 */
export async function recogniseCallAudio(
  session: Session,
  context: SessionContext,
  capture: Capture,
  heard: Heard,
): Promise<void> {
  const { voice, log } = context;
  const { companyId: company_id, userId, person, id } = session;
  const meeting = capture.plan?.meeting;
  const audio = oneVoice(heard) ? heard.audio?.() : null;
  if (!voice || !meeting?.meeting_id || !audio) return;
  const own = person.email?.toLowerCase();
  const emails = [...meeting.invitees].filter((email) => email.toLowerCase() !== own);
  try {
    const scope = { company_id, user_id: userId };
    const found = await voice.recognise(scope, { user_ids: [], emails }, audio);
    if (!found || found === userId) return;
    if (!context.keeps(session, meeting.meeting_id, found)) return;
    if (!(await markVoiceMatch(context, scope, found, heard, id))) return;
    keepVoiceSentence(session, context, found, heard, "system", meeting.meeting_id);
  } catch (error) {
    log("voice_failed", { session_id: id, code: errorCode(error) });
  } finally {
    audio.fill(0);
  }
}

/**
 * A sentence of the room that no seat gave to anybody: matched among the joined and the invited.
 * A recognised person without a phone here has it kept; one with a phone gets it there.
 */
export async function recogniseRoomAudio(
  session: Session,
  context: SessionContext,
  room: RoomMeeting,
  heard: Heard,
): Promise<string | null> {
  const { voice, log } = context;
  const { companyId: company_id, id } = session;
  const audio = oneVoice(heard) ? heard.audio?.() : null;
  if (!audio) return null;
  try {
    const joined = room.participants().map((p) => p.user_id);
    // Nobody joined: nobody's calendar says who was invited (D-060).
    const [first] = joined;
    if (!voice || !first) return null;
    const among = { user_ids: joined, emails: [...room.invitees()] };
    const scope = { company_id, user_id: first };
    const found = await voice.recognise(scope, among, audio);
    if (!found) return null;
    // Before anything comes of it: the sentence must be findable again (D-065).
    if (!(await markVoiceMatch(context, scope, found, heard, room.sessionOf(found) ?? id))) {
      return null;
    }
    if (!room.ended && !room.participants().some((p) => p.user_id === found)) {
      keepVoiceSentence(session, context, found, heard, "room", room.meetingId);
    }
    return found;
  } catch (error) {
    log("voice_failed", { session_id: id, code: errorCode(error) });
    return null;
  } finally {
    audio.fill(0);
  }
}
