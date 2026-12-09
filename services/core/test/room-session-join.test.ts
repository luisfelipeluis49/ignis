// Room join admission, phone/device pairing, and seat-targeted cards through the gateway
// (AGENTS.md F15, 7.3, 8.5, D-053, D-061). Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { encodeFrame, FRAME_SOURCE } from "@ignis/contracts";
import { newCode } from "../src/codes.ts";
import type { Scope } from "../src/storage/index.ts";
import { admitted, Client, eventually, refused, START } from "./helpers.ts";
import {
  createRoomSessionHarness,
  PAUSE,
  PHONE,
  PRIVATE,
  type RoomSessionHarness,
  roomSessionEnabled,
  SENTENCE,
  tokenFor,
  tone,
  types,
} from "./room-session-helpers.ts";

describe.skipIf(!roomSessionEnabled)(
  "a room meeting: joining and seats through the gateway",
  () => {
    let h: RoomSessionHarness;

    beforeAll(async () => {
      h = await createRoomSessionHarness("join");
    });

    afterAll(async () => {
      await h?.close();
    });

    it("joins only a started meeting of one's own company", async () => {
      const { gateway, people, outsider, room, startDevice, join, call } = h;
      const made = await room("Sala");
      const ana = tokenFor(people.ana as Scope);
      const path = `/rooms/${made.join_code}/join`;
      const idle = await call("POST", path, ana, {});
      expect(idle).toMatchObject({ status: 409, body: { code: "no_active_meeting" } });
      // Created but not started by the device's socket: still none.
      await call("POST", "/sessions", made.token, { mode: "meeting" });
      expect((await call("POST", path, ana, {})).status).toBe(409);
      expect((await call("POST", "/sessions", made.token)).status).toBe(422);
      const device = await startDevice(made);
      const theirs = await call("POST", path, tokenFor(outsider), {});
      expect(theirs.status).toBe(404);
      expect(await call("POST", `/rooms/${newCode()}/join`, ana, {})).toEqual(theirs);
      const phone = await join(made.join_code, "ana");
      expect(phone.meeting_id).toBe(device.meeting_id);
      // The room's profile, whatever the phone asked for.
      expect(phone.state.payload).toMatchObject({ profile: "team", meeting_id: device.meeting_id });
      const stream = `${gateway.base.replace("http", "ws")}/v1/stream?session=`;
      expect(await refused(`${stream}${phone.session_id}`, tokenFor(outsider))).toBe(404);
      expect(await refused(`${stream}${phone.session_id}`, made.token)).toBe(404);
      // A phone captures nothing, and a device only its room.
      const asking = call("POST", path, tokenFor(people.bia as Scope), {});
      const other = await admitted(device.client, asking);
      const mic = await Client.open(other.body.stream_url, tokenFor(people.bia as Scope));
      mic.send(START(["mic"]));
      expect((await mic.next("error")).payload.code).toBe("invalid_message");
      device.client.send({ type: "seat.claim" });
      expect((await device.client.next("error")).payload.code).toBe("invalid_message");
      mic.socket.close();
    });

    const waiting = (client: Client) =>
      client.events.flatMap((e) => (e.type === "join.requested" ? [e.payload.count] : []));

    it("lets a phone in only when the room's button is pressed", async () => {
      const { people, room, startDevice, call } = h;
      const made = await room("Cedro");
      const device = await startDevice(made);
      const path = `/rooms/${made.join_code}/join`;
      const [ana, bia, caio] = ["ana", "bia", "caio"].map((n) => tokenFor(people[n] as Scope));

      const ignored = await call("POST", path, ana as string, {});
      expect(ignored).toMatchObject({ status: 403, body: { code: "not_admitted" } });
      await eventually(() => expect(waiting(device.client)).toEqual([1, 0]));

      // One press admits everyone waiting then, and nobody who asks after it.
      const first = call("POST", path, ana as string, {});
      const second = call("POST", path, bia as string, {});
      await eventually(() => expect(waiting(device.client).at(-1)).toBe(2));
      device.client.send({ type: "join.accept" });
      expect((await first).status).toBe(200);
      expect((await second).status).toBe(200);
      const late = await call("POST", path, caio as string, {});
      expect(late.status).toBe(403);

      // Once admitted, a dropped phone returns without a press; the others still need one.
      const phone = await Client.open((await first).body.stream_url, ana as string);
      phone.send(PHONE);
      await phone.next("session.state");
      // A phone's own "accept" is refused.
      const asking = call("POST", path, caio as string, {});
      await eventually(() => expect(waiting(device.client).at(-1)).toBe(1));
      phone.send({ type: "join.accept" });
      expect((await phone.next("error")).payload.code).toBe("invalid_message");
      expect((await asking).status).toBe(403);
      phone.socket.close();
      await phone.closed;
      const asked = waiting(device.client).length;
      expect((await call("POST", path, ana as string, {})).status).toBe(200);
      expect(waiting(device.client)).toHaveLength(asked);

      // A new meeting of the room asks again.
      const next = await startDevice(made);
      expect((await call("POST", path, ana as string, {})).status).toBe(403);
      next.client.send({ type: "session.stop", reason: "user" });
    }, 30_000);

    it("limits who waits, forgets a phone that gave up and answers when the room ends", async () => {
      const { gateway, people, room, startDevice, call } = h;
      const made = await room("Angico");
      const device = await startDevice(made);
      const path = `/rooms/${made.join_code}/join`;
      const ana = tokenFor(people.ana as Scope);
      const gaveUp = new AbortController();
      const dropped = fetch(`${gateway.base}/v1${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${ana}` },
        signal: gaveUp.signal,
      }).catch(() => "aborted");
      const held = call("POST", path, ana, {});
      await eventually(() => expect(waiting(device.client).at(-1)).toBe(2));
      expect(await call("POST", path, ana, {})).toMatchObject({
        status: 429,
        body: { code: "rate_limited" },
      });
      gaveUp.abort();
      expect(await dropped).toBe("aborted");
      await eventually(() => expect(waiting(device.client).at(-1)).toBe(1));
      device.client.send({ type: "session.stop", reason: "user" });
      expect(await held).toMatchObject({ status: 409, body: { code: "no_active_meeting" } });
    }, 30_000);

    it("gives a seat's words and cards to its phone only", async () => {
      const {
        storage,
        jobs,
        people,
        database,
        room,
        startDevice,
        join,
        claim,
        call,
        query,
        urlFor,
      } = h;
      const made = await room("Ipê");
      const device = await startDevice(made);
      const [ana, bia, caio] = [
        await join(made.join_code, "ana"),
        await join(made.join_code, "bia"),
        await join(made.join_code, "caio"),
      ];
      jobs.length = 0;
      // Nobody has claimed: nothing for anybody, and nothing kept.
      await device.doa(40);
      await device.say(SENTENCE);
      await device.client.settled();
      expect(await claim(ana)).toEqual({ bound: true, angle_deg: 40 });
      await Bun.sleep(PAUSE);
      await device.doa(200);
      expect(await claim(bia)).toEqual({ bound: true, angle_deg: 200 });
      // A direction nobody claimed.
      await Bun.sleep(PAUSE);
      await device.doa(120);
      await device.say(SENTENCE);
      await Bun.sleep(200);
      for (const phone of [ana, bia, caio])
        for (const type of PRIVATE) expect(types(phone.client)).not.toContain(type);
      expect(jobs).toEqual([]);

      await Bun.sleep(PAUSE);
      await device.doa(43);
      await device.say(SENTENCE);
      const card = await ana.client.next("card.shown");
      const ids = people.ana as Scope;
      expect(card.payload).toMatchObject({ expression: "postpone", targets: [ids.user_id] });
      const line = await ana.client.next("transcript.line");
      expect(line.payload.speaker.user_id).toBe(ids.user_id);
      await eventually(() => expect(jobs.some((job) => job.type === "sentence")).toBe(true));
      await Bun.sleep(100);
      for (const phone of [bia, caio, device])
        for (const type of PRIVATE) expect(types(phone.client)).not.toContain(type);
      // Only the seat's owner has anything for the slow path.
      expect(new Set(jobs.map((job) => job.scope.user_id))).toEqual(new Set([ids.user_id]));
      expect(bia.client.events.filter((e) => e.type === "seat.state")).toHaveLength(1);

      // The seat's sentence is its owner's to keep, as one from their own microphone is (8.4).
      const job = jobs.find((j) => j.type === "sentence");
      if (job?.type !== "sentence") throw new Error("no sentence");
      expect(await storage.forUser(job.scope).saveSentence(job.session_id, job.sentence)).toBe(
        "stored",
      );

      // Real frames of the room source are timed against the readings.
      await Bun.sleep(PAUSE);
      await device.doa(198);
      for (const [i, packet] of tone(30).entries())
        device.client.socket.send(encodeFrame(FRAME_SOURCE.room, i + 1, packet));
      const heard = await bia.client.next("transcript.line");
      expect(heard.payload.speaker.user_id).toBe((people.bia as Scope).user_id);
      expect(ana.client.events.filter((e) => e.type === "transcript.line")).toHaveLength(1);
      for (const type of PRIVATE) expect(types(device.client)).not.toContain(type);

      // A seat two people claim is nobody's, and each is told only about themselves.
      await Bun.sleep(PAUSE);
      await device.doa(200);
      expect(await claim(caio)).toEqual({ bound: false, angle_deg: null });
      expect((await bia.client.next("seat.state")).payload).toEqual({
        bound: false,
        angle_deg: null,
      });
      expect(ana.client.events.filter((e) => e.type === "seat.state")).toHaveLength(1);

      // The room stops: every phone stops and the meeting ends.
      device.client.send({ type: "session.stop", reason: "user" });
      for (const phone of [ana, bia, caio])
        await eventually(() =>
          expect(
            phone.client.events.some(
              (e) => e.type === "session.state" && e.payload.status === "stopped",
            ),
          ).toBe(true),
        );
      await eventually(async () => {
        const [meeting] = await query(
          urlFor(database),
          `SELECT ended_at FROM meetings WHERE id = '${device.meeting_id}'`,
        );
        expect(meeting?.ended_at).not.toBeNull();
      });
      const rows = await query(
        urlFor(database),
        `SELECT user_id, device_id FROM sessions WHERE meeting_id = '${device.meeting_id}'`,
      );
      expect(rows.filter((r) => r.device_id === made.device_id && !r.user_id)).toHaveLength(1);
      expect(rows).toHaveLength(4);
      expect((await call("POST", `/rooms/${made.join_code}/join`, ana.auth, {})).status).toBe(409);
    }, 30_000);
  },
);
