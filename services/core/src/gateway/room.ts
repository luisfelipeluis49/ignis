// One room's meeting (AGENTS.md F15, 7.3, 8.5), in this process only (D-048): the device that
// hears it, the phones that joined and whose words are whose. Speech goes only where it is
// attributed: a sentence of a claimed seat is its owner's, and context for the others, never a
// line of their panels (D-038). Unattributed speech goes to nobody and nothing of it is kept.
import type { Profile, TranslationPayload } from "@ignis/contracts";
import type { Participant } from "../intelligence/types.ts";
import { Door } from "./door.ts";
import type { Heard } from "./fastpath.ts";
import type { RoomVoice, Taken } from "./roomvoice.ts";
import { LIVE_MS, Seats } from "./seats.ts";

/** Readings this much before and after a sentence count as during it. Provisional. */
const SLACK_MS = 300;
/** Sentences in progress remembered at once. */
const MAX_OPEN_SEGMENTS = 32;

/** A joined phone that is listening now. */
export interface Phone {
  participant: Participant;
  session_id: string;
  /** Addresses invited to the event of this person's calendar (D-060). */
  invitees: ReadonlySet<string>;
  /** The rooms and places that event names. */
  places: readonly string[];
  /** A sentence of this person's seat, partial or final. */
  own(heard: Heard): void;
  /** An interpreted sentence, for whoever asked for the mode (7.9). */
  translation?(translation: TranslationPayload): void;
  /** Another person's finished sentence. */
  context(heard: Heard): void;
  /** Somebody joined or left. */
  changed(): void;
}

/** Names compared without case, spacing or a trailing capacity such as "(8)". */
const placeName = (name: string): string =>
  name
    .normalize("NFKC")
    .replace(/\(\d+\)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

export class RoomMeeting {
  readonly companyId: string;
  readonly roomId: string;
  /** What calendar events call this room; empty matches none. */
  readonly roomName: string;
  readonly meetingId: string;
  readonly profile: Profile;
  readonly interpreterAllowed: boolean;
  readonly greetingOn: boolean;
  readonly seats = new Seats();
  /** Which phones were let in (D-067). */
  readonly door = new Door();
  /** What the device says and what is said to Ignis, while it captures. */
  voice: RoomVoice | null = null;
  /**
   * Whose voice a sentence of no claimed seat is (D-014); set by the device's session only when
   * voice recognition is on. Resolves to a consenting joined or invited person, or null.
   */
  recognise: ((heard: Heard) => Promise<string | null>) | null = null;
  /** Once a meeting, however often the device reconnects. */
  greeted = false;
  /** The device has started: phones may join. */
  started = false;
  ended = false;
  private readonly phones = new Map<string, Phone>();
  /** Whose each unfinished sentence is. */
  private readonly open = new Map<string, string | null>();

  constructor(meeting: {
    companyId: string;
    roomId: string;
    roomName?: string;
    meetingId: string;
    profile: Profile;
    interpreterAllowed?: boolean;
    greetingOn?: boolean;
  }) {
    this.companyId = meeting.companyId;
    this.roomId = meeting.roomId;
    this.roomName = meeting.roomName ?? "";
    this.meetingId = meeting.meetingId;
    this.profile = meeting.profile;
    this.interpreterAllowed = meeting.interpreterAllowed ?? false;
    this.greetingOn = meeting.greetingOn ?? false;
  }

  /** The session of that person's phone, if it is listening now. */
  sessionOf(user_id: string): string | undefined {
    return this.phones.get(user_id)?.session_id;
  }

  /** To that person's phone, if it is listening now. */
  translation(user_id: string, payload: TranslationPayload): void {
    this.phones.get(user_id)?.translation?.(payload);
  }

  /** Returns what takes this phone out again. */
  listen(phone: Phone): () => void {
    const { user_id } = phone.participant;
    this.phones.set(user_id, phone);
    this.tell(user_id);
    return () => {
      if (this.phones.get(user_id) !== phone) return;
      this.phones.delete(user_id);
      this.tell(user_id);
    };
  }

  /** The people listening now. */
  participants(): Participant[] {
    return [...this.phones.values()].map((phone) => phone.participant);
  }

  /**
   * Who was invited, as far as the joined people's calendar events that name this room say
   * (D-060): an event held elsewhere says nothing about who is here. Never stored.
   */
  invitees(): Set<string> {
    const room = placeName(this.roomName);
    const here = [...this.phones.values()].filter(
      (phone) => room !== "" && phone.places.some((place) => placeName(place) === room),
    );
    return new Set(here.flatMap((phone) => [...phone.invitees]));
  }

  heard(heard: Heard): void {
    if (this.ended) return;
    // Before anything: Ignis's own voice reaches no seat.
    if (this.voice?.isEcho(heard)) {
      this.open.delete(heard.line.segment_id);
      return;
    }
    const user_id = this.attribute(heard);
    // Interpreter mode takes every sentence, whoever's it is (7.9).
    const speaker = user_id !== null && this.phones.has(user_id) ? user_id : null;
    const taken = this.voice?.hear(heard, speaker);
    if (user_id !== null) {
      this.deliver(user_id, heard, taken);
      return;
    }
    if (!heard.line.final || !this.recognise) return;
    // 8.5: a recognised voice counts like a claimed seat; an unrecognised one is left out.
    void this.recognise({
      ...heard,
      ...(taken?.unrecognised ? { unrecognised: true } : {}),
    }).then((found) => {
      // Without a phone here the sentence is stored and goes no further.
      if (found !== null && !this.ended && this.phones.has(found))
        this.deliver(found, { ...heard, recognised: true }, taken);
    });
  }

  /** To that person's phone, if it is listening; for the others it is context. */
  private deliver(user_id: string, heard: Heard, taken: Taken | undefined): void {
    const theirs: Heard = {
      ...heard,
      ...(taken?.command ? { command: true } : {}),
      ...(taken?.unrecognised ? { unrecognised: true } : {}),
      source: "room",
      line: { ...heard.line, speaker: { user_id, label: user_id } },
    };
    this.phones.get(user_id)?.own(theirs);
    if (!heard.line.final) return;
    for (const [other, phone] of this.phones) if (other !== user_id) phone.context(theirs);
  }

  /** Whose seat the sentence came from; null when that is not clear. */
  private attribute(heard: Heard): string | null {
    const { segment_id, final } = heard.line;
    let user_id = this.speakerOf(heard);
    // A sentence that changed hands is nobody's from then on.
    if (this.open.has(segment_id) && this.open.get(segment_id) !== user_id) user_id = null;
    if (final) this.open.delete(segment_id);
    // An early partial may precede its first readings: only an owned one is remembered.
    else if (user_id !== null || this.open.has(segment_id)) {
      this.open.set(segment_id, user_id);
      if (this.open.size > MAX_OPEN_SEGMENTS)
        this.open.delete(this.open.keys().next().value as string);
    }
    return user_id;
  }

  private speakerOf(heard: Heard): string | null {
    const { words } = heard;
    // The recogniser told two voices apart within it.
    const voices = new Set(words.flatMap((w) => (w.speaker === undefined ? [] : [w.speaker])));
    if (voices.size > 1) return null;
    const first = words[0];
    const last = words.at(-1);
    const ago = last && heard.ago(last.endMs);
    const now = performance.now();
    // Without a time for its audio, the sentence is what is heard now.
    let from = now - LIVE_MS;
    let to = now;
    if (first && last && ago !== undefined) {
      to = now - ago + SLACK_MS;
      from = now - ago - (last.endMs - first.startMs) - SLACK_MS;
    }
    return this.seats.owner(this.seats.during(from, to));
  }

  private tell(but: string): void {
    for (const [user_id, phone] of this.phones) if (user_id !== but) phone.changed();
  }
}
