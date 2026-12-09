// Meeting grouping through the gateway against a real Postgres, with real Opus frames.
// Skipped without DATABASE_URL, except in CI. Nothing leaves this machine.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { FRAME_SOURCE } from "@ignis/contracts";
import { signToken } from "../src/auth.ts";
import { Client, eventually, KEY, STOP } from "./helpers.ts";
import {
  createMeetingsHarness,
  event,
  type MeetingsHarness,
  meetingsPgEnabled,
  seenBy,
} from "./meetings-helpers.ts";

describe.skipIf(!meetingsPgEnabled)("meetings through the gateway", () => {
  let h: MeetingsHarness;

  beforeAll(async () => {
    h = await createMeetingsHarness("grp");
  }, 30_000);

  afterAll(async () => {
    await h?.close();
  });

  it("groups two invitees: each voice once, and no line in another's panel", async () => {
    const {
      ana,
      ben,
      acme,
      invite,
      join,
      onIgnis,
      saved,
      quiet,
      lines,
      sql,
      urlFor,
      database,
      storage,
      jobs,
    } = h;
    invite(event([ana.email, ben.email]), ana, ben);
    const a = await join(ana);
    const b = await join(ben);
    expect(a.state.meeting_id).not.toBeNull();
    expect(b.state.meeting_id).toBe(a.state.meeting_id);
    expect(onIgnis(b.state).sort()).toEqual([ana.user_id, ben.user_id].sort());
    expect(onIgnis(a.state)).toEqual([ana.user_id]);
    expect(onIgnis((await a.client.next("session.state")).payload).length).toBe(2);
    expect(a.keyterms).toContain("Zephyr");
    expect(a.keyterms).toContain("ben");
    expect(saved.get(`${ana.company_id}:${a.session_id}`)?.pack.terms[0]?.surface).toBe("Zephyr");

    // Nobody on a grouped mic: the far end is transcribed.
    await b.say(FRAME_SOURCE.system);
    expect(b.streams.system.voiced).toBeGreaterThan(5);
    // Ana speaks: her voice is transcribed on her mic, and not again from Ben's call audio.
    const before = b.streams.system.voiced;
    await a.say(FRAME_SOURCE.mic);
    await b.say(FRAME_SOURCE.system);
    expect(a.streams.mic.voiced).toBeGreaterThan(5);
    expect(b.streams.system.voiced).toBe(before);
    expect(b.streams.mic.voiced).toBe(0);
    await quiet();
    await b.say(FRAME_SOURCE.system);
    expect(b.streams.system.voiced).toBeGreaterThan(before);

    await quiet();
    const secret = "the Zephyr numbers are confidential";
    a.streams.mic.inject(secret);
    await eventually(() => expect(JSON.stringify(lines(a.client))).toContain("confidential"));
    await Bun.sleep(100);
    expect(JSON.stringify(b.client.events)).not.toContain("confidential");

    await a.stop();
    await eventually(() => expect(saved.has(`${ana.company_id}:${a.session_id}`)).toBe(false));
    await b.stop();
    const meeting = a.state.meeting_id as string;
    await eventually(async () => {
      const rows = await sql(
        urlFor(database),
        `SELECT s.user_id, s.stop_reason, s.ended_at, m.ended_at AS meeting_ended
           FROM sessions s JOIN meetings m ON m.id = s.meeting_id WHERE m.id = '${meeting}'`,
      );
      expect(rows.length).toBe(2);
      for (const row of rows) {
        expect(row.stop_reason).toBe("user");
        expect(row.ended_at).not.toBeNull();
        expect(row.meeting_ended).not.toBeNull();
      }
      expect([...(await storage.forCompany(acme).termUses()).values()]).toEqual([1]);
    });
    // Ben stored nothing of what Ana said.
    const stored = jobs.filter((job) => job.scope.user_id === ben.user_id);
    expect(JSON.stringify(stored)).not.toContain("confidential");
  }, 20_000);

  it("groups nobody who is not invited, whatever calendar id the client names", async () => {
    const { ana, eve, calendar, invite, join, onIgnis, quiet } = h;
    const meeting = event([ana.email, benEmail(h)], {
      uid: "uid-private",
      event_id: "evt-private",
    });
    invite(meeting, ana);
    // Eve's calendar does not list her on the event she names.
    calendar.events.set(eve.connection, [meeting]);
    const a = await join(ana);
    const e = await join(eve, "evt-private");
    expect(e.state.meeting_id).toBeNull();
    expect(onIgnis(e.state)).toEqual([eve.user_id]);
    await a.say(FRAME_SOURCE.mic);
    await e.say(FRAME_SOURCE.system);
    expect(e.streams.system.voiced).toBeGreaterThan(5);
    await a.stop();
    await e.stop();
    await quiet();
  }, 20_000);

  it("reveals no colleague through an own calendar that is somebody else's", async () => {
    const { ana, ben, eve, calendar, join, quiet } = h;
    const listed = event([eve.email, ana.email, ben.email, "eve@home.test"], { uid: "uid-home" });
    calendar.events.set(eve.connection, [seenBy(listed, "eve@home.test")]);
    const e = await join(eve, "evt-1");
    expect(e.state.meeting_id).toBeNull();
    expect(e.state.participants.map((p) => p.user_id)).toEqual([eve.user_id]);
    await e.stop();
    await quiet();
  }, 20_000);

  it("shares nothing, not even the row, with a copy its people do not list", async () => {
    const { ana, ben, eve, invite, join, onIgnis, lines, quiet } = h;
    const real = event([ana.email, ben.email], { uid: "uid-copied" });
    invite(real, ana);
    invite({ ...real, invitees: [...real.invitees, { email: eve.email, declined: false }] }, eve);
    const a = await join(ana);
    const e = await join(eve);
    expect(onIgnis(e.state)).toEqual([eve.user_id]);
    expect(e.state.meeting_id).not.toBe(a.state.meeting_id);
    await a.say(FRAME_SOURCE.mic);
    await e.say(FRAME_SOURCE.system);
    expect(e.streams.system.voiced).toBeGreaterThan(5);
    a.streams.mic.inject("only for the invited");
    await eventually(() => expect(lines(a.client).length).toBeGreaterThan(0));
    await Bun.sleep(100);
    expect(JSON.stringify(e.client.events)).not.toContain("only for the invited");
    await a.stop();
    await e.stop();
    await quiet();
  }, 20_000);

  it("never groups across companies, even with one iCalUID and both addresses listed", async () => {
    const { ana, gil, invite, join, quiet } = h;
    const shared = event([ana.email, gil.email], { uid: "uid-client-call" });
    invite(shared, ana, gil);
    const a = await join(ana);
    const g = await join(gil);
    expect(a.state.meeting_id).not.toBeNull();
    expect(g.state.meeting_id).not.toBe(a.state.meeting_id);
    expect(g.state.participants.map((p) => p.user_id)).toEqual([gil.user_id]);
    await a.say(FRAME_SOURCE.mic);
    await g.say(FRAME_SOURCE.system);
    expect(g.streams.system.voiced).toBeGreaterThan(5);
    await a.stop();
    await g.stop();
    await quiet();
  }, 20_000);

  const endedAt = async (meeting: string | null) =>
    (await h.sql(h.urlFor(h.database), `SELECT ended_at FROM meetings WHERE id = '${meeting}'`))[0]
      ?.ended_at;

  it("keeps a meeting open over a reconnect, and ends it with its last session", async () => {
    const { ana, invite, join, gateway } = h;
    invite(event([ana.email], { uid: "uid-reconnect" }), ana);
    const a = await join(ana);
    const meeting = a.state.meeting_id;
    a.client.socket.close();
    await a.client.closed;
    const auth = signToken({ ...ana, role: "member" }, KEY, "sa-east-1", "dev");
    const url = `${gateway.base.replace("http", "ws")}/v1/stream?session=${a.session_id}`;
    const again = await Client.open(url, auth);
    expect((await again.start()).payload.meeting_id).toBe(meeting);
    await Bun.sleep(100);
    expect(await endedAt(meeting)).toBeNull();
    again.send(STOP);
    await eventually(async () => expect(await endedAt(meeting)).not.toBeNull());
    again.socket.close();
  });

  it("gives a grouped listener the judge's card for what a colleague did not catch", async () => {
    const { ana, ben, invite, join, lines, quiet } = h;
    invite(event([ana.email, ben.email], { uid: "uid-case-9" }), ana, ben);
    const a = await join(ana);
    const b = await join(ben);
    b.streams.mic.inject("The budget for next quarter is still open.");
    await eventually(() => expect(lines(b.client).length).toBe(1));
    a.streams.mic.inject("Sorry, what do you mean?");
    const card = (await b.client.next("card.shown")).payload;
    expect(card.signal).toBe("not_understood");
    expect(card.targets).toEqual([ben.user_id]);
    expect(lines(b.client).length).toBe(1);
    expect(a.client.events.some((e) => e.type === "card.shown")).toBe(false);
    await a.stop();
    await b.stop();
    await quiet();
  });

  it("goes on alone when the calendar cannot be read", async () => {
    const { ana, calendar, invite, join } = h;
    invite(event([ana.email]), ana);
    calendar.down = true;
    const a = await join(ana);
    calendar.down = false;
    expect(a.state.meeting_id).toBeNull();
    await a.say(FRAME_SOURCE.mic);
    expect(a.streams.mic.voiced).toBeGreaterThan(5);
    await a.stop();
  });
});

function benEmail(h: MeetingsHarness) {
  return h.ben.email;
}
