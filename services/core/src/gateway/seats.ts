// Seats of a room, from the array's direction of arrival (AGENTS.md 8.5, F15). Pure: the caller
// gives every time. A track is one direction; a person binds one with "This is me" for the
// meeting. Whatever is unclear is nobody's. Every number here is provisional until a hardware
// test (20.3).

/** Readings within this of a track's angle are that track. */
export const MATCH_DEG = 20;
/** A quieter reading says nothing of where a voice is. */
const MIN_ENERGY = 0.05;
/** The share of the energy one track needs for a stretch of sound to be its own. */
const DOMINANCE = 2 / 3;
const MIN_READINGS = 2;
/** The "live" voice: what is heard now. */
export const LIVE_MS = 2000;
const KEPT_MS = 60_000;
const MAX_READINGS = 3000;
const MAX_TRACKS = 16;
/** How fast a track's angle follows its readings. */
const FOLLOW = 0.1;

const around = (degrees: number) => ((degrees % 360) + 360) % 360;
/** The signed turn from `a` to `b`, in -180..180. */
export const turn = (a: number, b: number) => around(b - a + 180) - 180;

export interface Claim {
  bound: boolean;
  /** Who lost this seat because somebody else claimed it too. */
  released: string | null;
}

export class Seats {
  private readonly angles: number[] = [];
  private readings: { track: number; energy: number; at: number }[] = [];
  private readonly owners = new Map<number, string>();

  hear(angle: number, energy: number, at: number): void {
    if (!Number.isFinite(angle) || !(energy >= MIN_ENERGY)) return;
    let track = -1;
    let nearest = MATCH_DEG;
    for (const [i, known] of this.angles.entries()) {
      const apart = Math.abs(turn(known, angle));
      if (apart <= nearest) {
        track = i;
        nearest = apart;
      }
    }
    if (track >= 0) {
      const known = this.angles[track] as number;
      this.angles[track] = around(known + FOLLOW * turn(known, angle));
    } else if (this.angles.length < MAX_TRACKS) {
      track = this.angles.push(around(angle)) - 1;
    } else return;
    this.readings.push({ track, energy, at });
    while (this.readings.length > MAX_READINGS || (this.readings[0]?.at ?? at) < at - KEPT_MS)
      this.readings.shift();
  }

  /** The one track that dominates what was heard between the two times; null when none does. */
  during(from: number, to: number): number | null {
    const sums = new Map<number, { energy: number; count: number }>();
    let total = 0;
    for (const { track, energy, at } of this.readings) {
      if (at < from || at > to) continue;
      const sum = sums.get(track) ?? { energy: 0, count: 0 };
      sum.energy += energy;
      sum.count++;
      sums.set(track, sum);
      total += energy;
    }
    for (const [track, { energy, count }] of sums)
      if (count >= MIN_READINGS && energy >= DOMINANCE * total) return track;
    return null;
  }

  owner(track: number | null): string | null {
    return track === null ? null : (this.owners.get(track) ?? null);
  }

  /** The angle of the seat this person holds. */
  angleOf(user_id: string): number | null {
    for (const [track, owner] of this.owners)
      if (owner === user_id) return Math.round(this.angles[track] as number) % 360;
    return null;
  }

  /**
   * "This is me": the live track becomes this person's, in place of any seat they had. A track
   * somebody else holds is released by both, because one of them is wrong.
   */
  claim(user_id: string, now: number): Claim {
    this.release(user_id);
    const track = this.during(now - LIVE_MS, now);
    if (track === null) return { bound: false, released: null };
    const holder = this.owners.get(track);
    if (holder !== undefined) {
      this.owners.delete(track);
      return { bound: false, released: holder };
    }
    this.owners.set(track, user_id);
    return { bound: true, released: null };
  }

  release(user_id: string): void {
    for (const [track, owner] of this.owners) if (owner === user_id) this.owners.delete(track);
  }

  /** The device went away: what it last heard is not what is heard now. Seats stay. */
  quiet(): void {
    this.readings = [];
  }
}
