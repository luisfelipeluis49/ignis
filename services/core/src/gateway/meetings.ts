// Sessions of one meeting, grouped (AGENTS.md 9.4, D-038), either in-process (standalone tests)
// or coordinated across gateway instances through Valkey Pub/Sub + ephemeral membership hashes.
// Spoken text never enters Valkey keys: finished colleague sentences travel over Pub/Sub only
// while the sessions are live (D-048 / #91).
import { errorCode, type Log } from "../log.ts";
import {
  type ClusterMeetingMember,
  type GatewayCluster,
  type MeetingBusMessage,
  withAgo,
} from "./cluster.ts";
import type { Heard } from "./fastpath.ts";
import { newId } from "./ids.ts";

/** A mic quieter than this (RMS of 16-bit PCM) is nobody speaking. Provisional. */
export const SPEECH_RMS = 500;
/** A voice reaches the others' call audio later than its own mic: hold this long. Provisional. */
export const HANGOVER_MS = 700;
/** Frames of two sockets that arrive together. */
const ONSET_MS = 50;
/** Minimum spacing between speech-activity keepalives sent to peer gateway tasks. */
const SPK_PUBLISH_MS = 200;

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
  id: string;
  spec: MemberSpec;
  /** The latest burst of speech. */
  from: number;
  until: number;
  lastSentAt: number;
}

interface RemoteActive {
  member: ClusterMeetingMember;
  invitees: ReadonlySet<string>;
  from: number;
  until: number;
}

export type Who = Pick<MemberSpec, "company_id" | "key" | "user_id" | "email" | "invitees">;

const invited = (a: Who, b: Who): boolean =>
  a.user_id === b.user_id || (a.invitees.has(b.email) && b.invitees.has(a.email));

const remoteWho = (member: ClusterMeetingMember, invitees: ReadonlySet<string>): Who => ({
  company_id: member.company_id,
  key: member.key,
  user_id: member.user_id,
  email: member.email,
  invitees,
});

export class Meetings {
  private readonly groups = new Map<string, Set<Active>[]>();
  private readonly buses = new Map<
    string,
    {
      refs: number;
      remote: Map<string, RemoteActive>;
      unsub: Promise<() => Promise<void>>;
    }
  >();
  private readonly cluster: GatewayCluster | undefined;
  private readonly log: Log;

  constructor(cluster?: GatewayCluster, log: Log = () => {}) {
    this.cluster = cluster;
    this.log = log;
  }

  /**
   * The row of the live group that would take this person in. Null when the key has live groups
   * and none would (their row is not this person's); undefined when it has no live group.
   */
  async row(who: Who): Promise<string | null | undefined> {
    if (this.cluster) {
      const members = await this.cluster.getMeetingMembers(who.company_id, who.key);
      if (members.length > 0) {
        const match = members.find((m) => invited(remoteWho(m, new Set(m.invitees)), who));
        return match ? (match.meeting_id ?? undefined) : null;
      }
    }
    const all = this.groups.get(`${who.company_id} ${who.key}`);
    if (!all?.length) return undefined;
    const group = all.find((members) => [...members].every((m) => invited(m.spec, who)));
    return group ? ([...group][0]?.spec.meeting_id ?? undefined) : null;
  }

  private handleBusMessage(compositeKey: string, msg: MeetingBusMessage): void {
    const bus = this.buses.get(compositeKey);
    if (!bus) return;
    if (msg.t === "m.join") {
      if (this.hasLocalMember(compositeKey, msg.member.memberId)) return;
      const invitees = new Set(msg.member.invitees);
      bus.remote.set(msg.member.memberId, {
        member: msg.member,
        invitees,
        from: Number.POSITIVE_INFINITY,
        until: Number.NEGATIVE_INFINITY,
      });
      this.notifyMutual(compositeKey, remoteWho(msg.member, invitees));
      return;
    }
    if (msg.t === "m.leave") {
      const removed = bus.remote.get(msg.memberId);
      if (!removed) return;
      bus.remote.delete(msg.memberId);
      this.notifyMutual(compositeKey, remoteWho(removed.member, removed.invitees));
      return;
    }
    if (msg.t === "m.spk") {
      const target = bus.remote.get(msg.memberId);
      if (!target) return;
      if (msg.from < target.from || msg.from > target.until) target.from = msg.from;
      target.until = Math.max(target.until, msg.until);
      return;
    }
    if (msg.t === "m.said") {
      if (this.hasLocalMember(compositeKey, msg.memberId)) return;
      const all = this.groups.get(compositeKey);
      if (!all) return;
      const [company_id = "", ...rest] = compositeKey.split(" ");
      const key = rest.join(" ");
      const sender: Who = {
        company_id,
        key,
        user_id: msg.user_id,
        email: msg.email,
        invitees: new Set(msg.invitees),
      };
      for (const group of all) {
        for (const member of group) {
          if (member.spec.user_id !== msg.user_id && invited(member.spec, sender)) {
            member.spec.colleague(withAgo(msg.heard));
          }
        }
      }
    }
  }

  private hasLocalMember(compositeKey: string, memberId: string): boolean {
    const all = this.groups.get(compositeKey);
    if (!all) return false;
    return all.some((group) => [...group].some((m) => m.id === memberId));
  }

  private notifyMutual(compositeKey: string, who: Who): void {
    const all = this.groups.get(compositeKey);
    if (!all) return;
    for (const group of all) {
      if ([...group].every((m) => invited(m.spec, who))) {
        for (const member of group) member.spec.changed();
      }
    }
  }

  async join(spec: MemberSpec): Promise<Membership> {
    const key = `${spec.company_id} ${spec.key}`;
    const all = this.groups.get(key) ?? [];
    this.groups.set(key, all);
    let group = all.find((members) => [...members].every((m) => invited(m.spec, spec)));
    if (!group) {
      group = new Set();
      all.push(group);
    }
    const members = group;
    const memberId = newId("grp");
    const own: Active = {
      id: memberId,
      spec,
      from: Number.POSITIVE_INFINITY,
      until: Number.NEGATIVE_INFINITY,
      lastSentAt: Number.NEGATIVE_INFINITY,
    };
    members.add(own);

    const cluster = this.cluster;
    let bus = this.buses.get(key);
    if (cluster) {
      if (!bus) {
        const remote = new Map<string, RemoteActive>();
        const unsub = cluster.subscribeMeeting(spec.company_id, spec.key, (msg) =>
          this.handleBusMessage(key, msg),
        );
        bus = { refs: 0, remote, unsub };
        this.buses.set(key, bus);
      }
      bus.refs++;
      await bus.unsub;
      const memberRecord: ClusterMeetingMember = {
        memberId,
        owner: cluster.instanceId,
        company_id: spec.company_id,
        key: spec.key,
        meeting_id: spec.meeting_id,
        user_id: spec.user_id,
        email: spec.email,
        invitees: [...spec.invitees],
      };
      await cluster.addMeetingMember(memberRecord);
      const snapshot = await cluster.getMeetingMembers(spec.company_id, spec.key);
      for (const existing of snapshot) {
        if (this.hasLocalMember(key, existing.memberId) || bus.remote.has(existing.memberId))
          continue;
        bus.remote.set(existing.memberId, {
          member: existing,
          invitees: new Set(existing.invitees),
          from: Number.POSITIVE_INFINITY,
          until: Number.NEGATIVE_INFINITY,
        });
      }
      await cluster
        .publishMeeting(spec.company_id, spec.key, { t: "m.join", member: memberRecord })
        .catch((error) => this.log("meeting_sync_failed", { code: errorCode(error) }));
    }

    const remoteMutual = () => {
      if (!bus) return [];
      const list: RemoteActive[] = [];
      for (const remote of bus.remote.values()) {
        const rw = remoteWho(remote.member, remote.invitees);
        if ([...members].every((m) => invited(m.spec, rw))) list.push(remote);
      }
      return list;
    };

    const tell = () => {
      for (const other of members) if (other !== own) other.spec.changed();
    };
    tell();

    let left = false;
    return {
      users: () => {
        const set = new Set([...members].map((m) => m.spec.user_id));
        for (const r of remoteMutual()) set.add(r.member.user_id);
        return set;
      },
      speaking: (at) => {
        const wasIdle = at > own.until;
        if (wasIdle) own.from = at;
        own.until = Math.max(own.until, at + HANGOVER_MS);
        if (cluster && (wasIdle || at - own.lastSentAt >= SPK_PUBLISH_MS)) {
          own.lastSentAt = at;
          void cluster
            .publishMeeting(spec.company_id, spec.key, {
              t: "m.spk",
              memberId,
              from: own.from,
              until: own.until,
            })
            .catch(() => {});
        }
      },
      covered: (at) => {
        const remotes = remoteMutual();
        const total = members.size + remotes.length;
        if (total <= 1) return false;
        return (
          [...members].some((m) => at >= m.from - ONSET_MS && at < m.until) ||
          remotes.some((r) => at >= r.from - ONSET_MS && at < r.until)
        );
      },
      said: (heard) => {
        for (const other of members)
          if (other.spec.user_id !== spec.user_id) other.spec.colleague(heard);
        if (cluster) {
          void cluster
            .publishMeeting(spec.company_id, spec.key, {
              t: "m.said",
              memberId,
              user_id: spec.user_id,
              email: spec.email,
              invitees: [...spec.invitees],
              heard,
            })
            .catch(() => {});
        }
      },
      leave: () => {
        if (left || !members.delete(own)) return;
        left = true;
        tell();
        if (!members.size) {
          all.splice(all.indexOf(members), 1);
          if (!all.length) this.groups.delete(key);
        }
        if (cluster && bus) {
          bus.refs--;
          const unsubscribe = bus.refs <= 0 ? bus.unsub : null;
          if (bus.refs <= 0) this.buses.delete(key);
          void cluster
            .removeMeetingMember(spec.company_id, spec.key, memberId)
            .then(() =>
              cluster.publishMeeting(spec.company_id, spec.key, { t: "m.leave", memberId }),
            )
            .then(() => unsubscribe?.then((fn) => fn()))
            .catch(() => {});
        }
      },
    };
  }
}
