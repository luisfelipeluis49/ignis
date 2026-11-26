// Sessions of one meeting, grouped (AGENTS.md 9.4, D-038), in this process only: what one member
// says reaches another's fast path from memory, never a queue, a store or another panel. With
// more than one gateway task, members on different tasks are simply not grouped.
//
// Two people share a group only when the event each one's session resolved lists the other: an
// event somebody copied into their own calendar with another's iCalUID groups them with nobody.
import type { Heard } from "./fastpath.ts";

/** A mic quieter than this (RMS of 16-bit PCM) is nobody speaking. Provisional. */
export const SPEECH_RMS = 500;
/** A voice reaches the others' call audio later than its own mic: hold this long. Provisional. */
export const HANGOVER_MS = 700;
/** Frames of two sockets that arrive together. */
const ONSET_MS = 50;

export function loud(pcm16: Uint8Array): boolean {
  const view = new DataView(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength);
  const samples = Math.floor(pcm16.byteLength / 2);
  let sum = 0;
  for (let i = 0; i < samples; i++) sum += view.getInt16(i * 2, true) ** 2;
  return samples > 0 && Math.sqrt(sum / samples) >= SPEECH_RMS;
}

export interface MemberSpec {
  company_id: string;
  /** The hashed iCalUID and occurrence start. */
  key: string;
  /** The row this member's session is written under. */
  meeting_id: string | null;
  user_id: string;
  email: string;
  /** Everyone the resolved event lists, by address. */
  invitees: ReadonlySet<string>;
  /** Somebody joined or left. */
  changed(): void;
  /** Another member's finished microphone sentence, as context. */
  colleague(heard: Heard): void;
}

export interface Membership {
  /** Who is in the group, this member included. */
  users(): ReadonlySet<string>;
  /** This member's mic had speech in what arrived at `at` (server clock, milliseconds). */
  speaking(at: number): void;
  /** Whether a mic of the group was the active speaker at `at`; never so when alone. */
  covered(at: number): boolean;
  /** This member finished a sentence on their microphone. */
  said(heard: Heard): void;
  leave(): void;
}

interface Active {
  spec: MemberSpec;
  /** The latest burst of speech. */
  from: number;
  until: number;
}

export type Who = Pick<MemberSpec, "company_id" | "key" | "user_id" | "email" | "invitees">;

const invited = (a: Who, b: Who): boolean =>
  a.user_id === b.user_id || (a.invitees.has(b.email) && b.invitees.has(a.email));

export class Meetings {
  private readonly groups = new Map<string, Set<Active>[]>();

  /**
   * The row of the live group that would take this person in. Null when the key has live groups
   * and none would (their row is not this person's); undefined when it has no live group.
   */
  row(who: Who): string | null | undefined {
    const all = this.groups.get(`${who.company_id} ${who.key}`);
    if (!all?.length) return undefined;
    const group = all.find((members) => [...members].every((m) => invited(m.spec, who)));
    return group ? ([...group][0]?.spec.meeting_id ?? undefined) : null;
  }

  join(spec: MemberSpec): Membership {
    const key = `${spec.company_id} ${spec.key}`;
    const all = this.groups.get(key) ?? [];
    this.groups.set(key, all);
    let group = all.find((members) => [...members].every((m) => invited(m.spec, spec)));
    if (!group) {
      group = new Set();
      all.push(group);
    }
    const members = group;
    const own: Active = { spec, from: Number.POSITIVE_INFINITY, until: Number.NEGATIVE_INFINITY };
    members.add(own);
    const tell = () => {
      for (const other of members) if (other !== own) other.spec.changed();
    };
    tell();
    return {
      users: () => new Set([...members].map((m) => m.spec.user_id)),
      speaking: (at) => {
        if (at > own.until) own.from = at;
        own.until = Math.max(own.until, at + HANGOVER_MS);
      },
      covered: (at) =>
        members.size > 1 && [...members].some((m) => at >= m.from - ONSET_MS && at < m.until),
      said: (heard) => {
        for (const other of members)
          if (other.spec.user_id !== spec.user_id) other.spec.colleague(heard);
      },
      leave: () => {
        if (!members.delete(own)) return;
        tell();
        if (members.size) return;
        all.splice(all.indexOf(members), 1);
        if (!all.length) this.groups.delete(key);
      },
    };
  }
}
