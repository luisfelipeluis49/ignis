// Room voice, interpreter, boardroom privacy, revocation and logging through the gateway
// (AGENTS.md F15, 7.3, 8.5). Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Scope } from "../src/storage/index.ts";
import { type Client, eventually } from "./helpers.ts";
import {
  createRoomSessionHarness,
  ENGLISH,
  PAUSE,
  PORTUGUESE,
  type RoomSessionHarness,
  roomSessionEnabled,
  SENTENCE,
  tokenFor,
  types,
} from "./room-session-helpers.ts";

describe.skipIf(!roomSessionEnabled)("a room meeting: voice, interpreter, and revocation", () => {
  let h: RoomSessionHarness;

  beforeAll(async () => {
    h = await createRoomSessionHarness("voice");
  });

  afterAll(async () => {
    await h?.close();
  });

  const spoken = (client: Client) =>
    client.events.flatMap((e) => (e.type === "ignis.speaking" ? [e.payload] : []));
  const translated = () => h.model.calls.filter((call) => call.task === "translate").length;

  it("greets, says asked words and interprets in a team room", async () => {
    const {
      admin,
      gateway,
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
    const made = await room("Jatobá");
    await call("PATCH", `/rooms/${made.room_id}`, tokenFor(admin), { greeting_on: true });
    const device = await startDevice(made);
    await eventually(() =>
      expect(spoken(device.client).map((s) => s.reason)).toEqual(["greeting", "greeting"]),
    );
    expect(device.client.down.length).toBeGreaterThan(0);
    const ana = await join(made.join_code, "ana");
    await device.doa(40);
    expect((await claim(ana)).bound).toBe(true);
    jobs.length = 0;

    await device.say("Ignis, como se diz guarda-chuva?");
    expect((await ana.client.next("card.shown")).payload.kind).toBe("asked_answer");
    await eventually(() =>
      expect(spoken(device.client).at(-1)).toMatchObject({
        reason: "asked_word",
        text: "umbrella. umbrella.",
      }),
    );
    // The phone says nothing of its own.
    expect(ana.client.down).toHaveLength(0);

    await device.say("Ignis, faz aquela coisa");
    const sentences = () => jobs.flatMap((j) => (j.type === "sentence" ? [j] : []));
    await eventually(() => expect(sentences()).toHaveLength(2));
    const [asked, unknown] = sentences();
    expect(asked?.sentence.unrecognised_command).toBeUndefined();
    expect(unknown?.sentence.unrecognised_command).toBe(true);
    if (!unknown) throw new Error("no sentence");
    await storage.forUser(unknown.scope).saveSentence(unknown.session_id, unknown.sentence);
    const kept = await query(
      urlFor(database),
      `SELECT user_id, unrecognised_command FROM utterances WHERE id = '${unknown.sentence.segment_id}'`,
    );
    expect(kept).toEqual([{ user_id: (people.ana as Scope).user_id, unrecognised_command: true }]);

    // Anyone may ask: a direction nobody claimed turns it on, and no phone is the requester.
    device.client.send({ type: "interrupt" });
    await Bun.sleep(PAUSE);
    await device.doa(150);
    await device.say("Oi Ignis, traduz pra gente");
    await eventually(() => expect(spoken(device.client).at(-1)?.reason).toBe("interpreter"));
    const panel = ana.client.events.length;
    await device.say(PORTUGUESE);
    const translation = (await device.client.next("translation")).payload;
    expect(translation).toMatchObject({ text: ENGLISH, language: "en", spoken: true });
    await eventually(() => expect(spoken(device.client).at(-1)?.text).toBe(ENGLISH));
    // Ignis coming back through the microphones.
    const before = translated();
    await device.say(ENGLISH);
    await device.client.settled();
    expect(translated()).toBe(before);
    expect(ana.client.events.length).toBe(panel);

    // Ana asks from her seat: what anybody says reaches her, and nobody else's phone.
    const bia = await join(made.join_code, "bia");
    device.client.send({ type: "interrupt" });
    await Bun.sleep(PAUSE);
    await device.doa(40);
    await device.say("Ignis, traduz pra gente");
    // No hints while on.
    await device.say(SENTENCE);
    await Bun.sleep(PAUSE);
    await device.doa(150);
    await device.say(PORTUGUESE);
    expect((await ana.client.next("translation")).payload.text).toBe(ENGLISH);
    expect(ana.client.events.filter((e) => e.type === "card.shown")).toHaveLength(1);
    expect(types(bia.client)).not.toContain("translation");

    await device.say("Ignis, pode parar");
    const stopped = translated();
    await device.say(PORTUGUESE);
    await device.client.settled();
    expect(translated()).toBe(stopped);
    expect(gateway.logs.join("\n")).not.toContain("relatório");
    device.client.send({ type: "session.stop", reason: "user" });
  }, 30_000);

  it("ends the room on a spoken stop, for its device and its phones", async () => {
    const { database, room, startDevice, join, call, query, urlFor } = h;
    const made = await room("Peroba");
    const device = await startDevice(made);
    const ana = await join(made.join_code, "ana");
    await device.say("Ignis, stop");
    expect((await device.client.next("session.state")).payload.status).toBe("stopped");
    expect((await ana.client.next("session.state")).payload.status).toBe("stopped");
    const late = await call("POST", `/rooms/${made.join_code}/join`, ana.auth, {});
    expect(late.status).toBe(409);
    await eventually(async () =>
      expect(
        await query(urlFor(database), "SELECT 1 FROM sessions WHERE stop_reason = 'spoken'"),
      ).toHaveLength(1),
    );
  }, 30_000);

  it("says nothing aloud in a boardroom unless the interpreter was allowed", async () => {
    const { admin, room, startDevice, join, claim, call } = h;
    const made = await room("Diretoria");
    const path = `/rooms/${made.room_id}`;
    const changed = await call("PATCH", path, tokenFor(admin), {
      profile: "boardroom",
      greeting_on: true,
    });
    expect(changed.body.interpreter_allowed).toBe(false);
    const device = await startDevice(made);
    const ana = await join(made.join_code, "ana");
    await device.doa(40);
    await claim(ana);
    await device.say("Ignis, como se diz guarda-chuva?");
    expect((await ana.client.next("card.shown")).payload.kind).toBe("asked_answer");
    await device.say("Ignis, translate for us");
    const before = translated();
    await device.say(PORTUGUESE);
    await Bun.sleep(200);
    expect(translated()).toBe(before);
    expect(spoken(device.client)).toEqual([]);
    expect(device.client.down).toHaveLength(0);
    device.client.send({ type: "session.stop", reason: "user" });

    // Allowed by an admin, from the next meeting on.
    await call("PATCH", path, tokenFor(admin), { interpreter_allowed: true });
    const next = await startDevice(made);
    await next.say("Ignis, translate for us");
    await eventually(() => expect(spoken(next.client).at(-1)?.reason).toBe("interpreter"));
    next.client.send({ type: "session.stop", reason: "user" });
  }, 30_000);

  it("closes a revoked device's socket and stops its phones", async () => {
    const { admin, gateway, storage, room, startDevice, join, call } = h;
    for (const how of ["route", "elsewhere"]) {
      const made = await room(how);
      const device = await startDevice(made);
      const phone = await join(made.join_code, "ana");
      // A recheck keeps a device that is still paired.
      await gateway.recheck();
      expect(device.client.socket.readyState).toBe(WebSocket.OPEN);
      if (how === "route") {
        const gone = await call("DELETE", `/devices/${made.device_id}`, tokenFor(admin));
        expect(gone.status).toBe(204);
      } else {
        await storage.forRooms(admin).revoke(made.device_id);
        await gateway.recheck();
      }
      await device.client.closed;
      await eventually(() =>
        expect(
          phone.client.events.some(
            (e) => e.type === "session.state" && e.payload.status === "stopped",
          ),
        ).toBe(true),
      );
      phone.client.socket.close();
    }
  });

  it("logs no join code or device token", () => {
    const { gateway, secrets } = h;
    const logged = gateway.logs.join("\n");
    expect(logged).toContain("/v1/rooms/:id/join");
    expect(logged).not.toContain("adiar");
    expect(secrets.length).toBeGreaterThan(4);
    for (const secret of secrets) {
      expect(logged).not.toContain(secret);
      expect(logged).not.toContain(secret.toLowerCase());
    }
  });
});
