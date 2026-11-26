// Room meetings (AGENTS.md F15, 7.3, 8.5, D-053, D-061): seats from simulated directions of
// arrival on their own, then a device and phones through the gateway against a real Postgres.
// The database tests are skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type ClientMessage,
  encodeFrame,
  FRAME_SOURCE,
  type Room,
  type ServerEvent,
  validateMeetingSessionCreated,
} from "@ignis/contracts";
import OpusScript from "opusscript";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { newCode } from "../src/codes.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import type { Heard } from "../src/gateway/fastpath.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import { RoomMeeting } from "../src/gateway/room.ts";
import { LIVE_MS, Seats } from "../src/gateway/seats.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany, registerRoomUnit } from "../src/storage/operator.ts";
import type { Job } from "../src/workers/queue.ts";
import { Client, eventually, type Gateway, KEY, refused, START, startGateway } from "./helpers.ts";

/** A final sentence whose words carry these speaker numbers, with no time for its audio. */
const sentence = (segment_id: string, speakers: number[], final = true): Heard => ({
  line: {
    segment_id,
    speaker: { user_id: null, label: "Other speaker 1" },
    text: "hello there",
    language: "en",
    at: new Date().toISOString(),
    final,
  },
  source: "room",
  words: speakers.map((speaker, i) => ({
    text: "hello",
    confidence: 1,
    startMs: i * 300,
    endMs: (i + 1) * 300,
    speaker,
  })),
  ago: () => undefined,
});

describe("whose sentence it is", () => {
  it("is nobody's with two voices in it, or once it changed hands", () => {
    const room = new RoomMeeting({
      companyId: "c",
      roomId: "r",
      meetingId: "m",
      profile: "team",
    });
    const got: string[] = [];
    room.listen({
      participant: {
        user_id: "ana",
        display_name: "Ana",
        native_language: "pt-BR",
        learning_language: "en",
        on_ignis: true,
      },
      invitees: new Set(["ana@acme.test"]),
      own: (heard) => got.push(heard.line.segment_id),
      context: () => {
        throw new Error("nobody else spoke");
      },
      changed: () => {},
    });
    expect(room.invitees()).toEqual(new Set(["ana@acme.test"]));
    const voice = (angle: number) => {
      room.seats.quiet();
      for (let i = 0; i < 3; i++) room.seats.hear(angle, 0.6, performance.now());
    };
    voice(10);
    room.seats.claim("ana", performance.now());
    room.heard(sentence("one", [0, 0]));
    room.heard(sentence("two voices", [0, 1]));
    room.heard(sentence("moved", [0], false));
    voice(180);
    room.heard(sentence("moved", [0], false));
    voice(10);
    room.heard(sentence("moved", [0]));
    expect(got).toEqual(["one", "moved"]);
  });
});

describe("seats", () => {
  /** Readings of one voice, 100 ms apart. */
  const speak = (seats: Seats, angle: number, from: number, count = 10) => {
    for (let i = 0; i < count; i++) seats.hear(angle + (i % 3) - 1, 0.6, from + i * 100);
  };

  it("keeps a track across jitter and the turn of the circle", () => {
    const seats = new Seats();
    for (const [i, angle] of [355, 4, 358, 7, 1].entries()) seats.hear(angle, 0.5, i * 100);
    expect(seats.claim("ana", 500)).toEqual({ bound: true, released: null });
    const angle = seats.angleOf("ana") as number;
    expect(angle > 350 || angle < 10).toBe(true);
    speak(seats, 3, 10_000);
    expect(seats.owner(seats.during(10_000, 11_000))).toBe("ana");
  });

  it("tells two seats apart, and gives an overlap to nobody", () => {
    const seats = new Seats();
    speak(seats, 40, 0);
    expect(seats.claim("ana", 1000).bound).toBe(true);
    speak(seats, 200, 5000);
    expect(seats.claim("ben", 6000).bound).toBe(true);
    expect(seats.owner(seats.during(0, 1000))).toBe("ana");
    expect(seats.owner(seats.during(5000, 6000))).toBe("ben");
    for (let i = 0; i < 10; i++) seats.hear(i % 2 ? 40 : 200, 0.6, 9000 + i * 100);
    expect(seats.during(9000, 10_000)).toBeNull();
    // A direction nobody claimed.
    speak(seats, 120, 20_000);
    expect(seats.owner(seats.during(20_000, 21_000))).toBeNull();
  });

  it("binds nothing without a live voice, and releases a seat two people claim", () => {
    const seats = new Seats();
    expect(seats.claim("ana", 0).bound).toBe(false);
    seats.hear(90, 0.01, 100);
    seats.hear(90, 0.6, 200);
    // Too quiet, and then a single reading.
    expect(seats.claim("ana", 300).bound).toBe(false);
    speak(seats, 90, 1000);
    expect(seats.claim("ana", 2000).bound).toBe(true);
    expect(seats.claim("ben", 2100)).toEqual({ bound: false, released: "ana" });
    expect(seats.angleOf("ana")).toBeNull();
    expect(seats.angleOf("ben")).toBeNull();
    // Long after, what was heard is not live.
    expect(seats.claim("ana", 60_000).bound).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_roomses_${suffix}`;
const login = `ignis_test_roomses_app_${suffix}`;
const PASSWORD = "ignis_test_only";

function urlFor(db: string, user?: string): string {
  const url = new URL(adminUrl as string);
  url.pathname = `/${db}`;
  if (user) {
    url.username = user;
    url.password = PASSWORD;
  }
  return url.toString();
}

async function query(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql)).rows;
  } finally {
    await client.end();
  }
}

/** 20 ms packets of a loud tone. */
function tone(count: number): Uint8Array[] {
  const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  const pcm = Buffer.alloc(640);
  const packets = Array.from({ length: count }, (_, n) => {
    for (let i = 0; i < 320; i++)
      pcm.writeInt16LE(
        Math.round(9000 * Math.sin((2 * Math.PI * 440 * (n * 320 + i)) / 16000)),
        i * 2,
      );
    return new Uint8Array(encoder.encode(pcm, 320));
  });
  encoder.delete();
  return packets;
}

const PHONE: ClientMessage = { ...(START([]) as object), profile: "boardroom" } as ClientMessage;
const DEVICE = { ...(START([]) as object), sources: ["room"] } as ClientMessage;
const SENTENCE = "I need to adiar my meeting tomorrow";
const types = (client: Client) => client.events.map((event) => event.type);
const PRIVATE: ServerEvent["type"][] = ["card.shown", "transcript.line", "suggestion.shown"];
/** Longer than what counts as the live voice. */
const PAUSE = LIVE_MS + 100;

describe.skipIf(!enabled)("a room meeting through the gateway", () => {
  let storage: Storage;
  let gateway: Gateway;
  const jobs: Job[] = [];
  let admin: Scope;
  let outsider: Scope;
  const people: Record<string, Scope> = {};
  /** Everything that must never be logged. */
  const secrets: string[] = [];

  const tokenFor = (scope: Scope) => signToken({ ...scope, role: "member" }, KEY);

  async function call(method: string, path: string, auth: string, body?: unknown) {
    const response = await fetch(`${gateway.base}/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${auth}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  const company = (name: string) =>
    createCompany(urlFor(database), {
      name,
      plan: "team",
      region: "sa-east-1",
      domains: [`${name}.test`],
      admin: {
        email: `boss@${name}.test`,
        display_name: "Boss",
        native_language: "pt-BR",
        learning_language: "en",
      },
    });

  /** A paired room and its device's token. */
  async function room(name: string) {
    const made = (await call("POST", "/rooms", tokenFor(admin), { name })).body as Room;
    const unit = await registerRoomUnit(urlFor(database), `IGN-${newUuid()}`);
    const paired = await call("POST", "/devices/room/pair", tokenFor(admin), {
      room_id: made.room_id,
      pairing_code: unit.pairing_code,
    });
    const issued = await call("POST", "/devices/room/token", "", {
      serial: unit.serial,
      secret: unit.secret,
    });
    secrets.push(made.join_code, issued.body.device_token as string);
    return {
      ...made,
      device_id: paired.body.device_id as string,
      token: issued.body.device_token as string,
    };
  }

  async function startDevice(made: { token: string }) {
    const created = await call("POST", "/sessions", made.token, { mode: "meeting" });
    expect(created.status).toBe(200);
    expect(validateMeetingSessionCreated(created.body)).toBe(true);
    const client = await Client.open(created.body.stream_url, made.token);
    client.send(DEVICE);
    expect((await client.next("session.state")).payload.status).toBe("active");
    const { session_id, meeting_id } = created.body;
    const doa = async (angle_deg: number) => {
      for (let i = 0; i < 5; i++) client.send({ type: "doa", angle_deg, energy: 0.6, at_ms: i });
      await client.settled();
    };
    const say = async (text: string) => {
      const said = await call("POST", `/dev/sessions/${session_id}/say`, made.token, {
        text,
        speaker_user_id: newUuid(),
        source: "room",
      });
      expect(said.status).toBe(204);
    };
    return { client, session_id, meeting_id, doa, say };
  }

  async function join(code: string, name: string) {
    const auth = tokenFor(people[name] as Scope);
    const joined = await call("POST", `/rooms/${code.toLowerCase()}/join`, auth, {});
    expect(joined.status).toBe(200);
    expect(validateMeetingSessionCreated(joined.body)).toBe(true);
    const client = await Client.open(joined.body.stream_url, auth);
    client.send(PHONE);
    const state = await client.next("session.state");
    return { client, auth, state, ...(joined.body as { session_id: string; meeting_id: string }) };
  }

  async function claim(phone: { client: Client }) {
    phone.client.send({ type: "seat.claim" });
    return (await phone.client.next("seat.state")).payload;
  }

  beforeAll(async () => {
    expect(Boolean(adminUrl), "DATABASE_URL must be set in CI").toBe(true);
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
    admin = await company("acme");
    outsider = await company("globex");
    for (const name of ["ana", "bia", "caio"]) {
      const added = await storage.forCompany(admin).addMember({
        email: `${name}@acme.test`,
        display_name: name,
        role: "member",
        native_language: "pt-BR",
        learning_language: "en",
      });
      people[name] = { company_id: admin.company_id, user_id: added.user_id };
    }
    gateway = await startGateway("dev", undefined, {
      people: storagePeople(storage),
      slow: {
        storage,
        queue: {
          publish: async (job) => void jobs.push(job),
          subscribe: async () => {},
          close: async () => {},
        },
      },
      limiter: memoryRateLimiter(),
    });
  });

  afterAll(async () => {
    await gateway?.close();
    await storage?.close();
    if (!adminUrl) return;
    await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
  });

  it("joins only a started meeting of one's own company", async () => {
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
    const other = await call("POST", path, tokenFor(people.bia as Scope), {});
    const mic = await Client.open(other.body.stream_url, tokenFor(people.bia as Scope));
    mic.send(START(["mic"]));
    expect((await mic.next("error")).payload.code).toBe("invalid_message");
    device.client.send({ type: "seat.claim" });
    expect((await device.client.next("error")).payload.code).toBe("invalid_message");
    mic.socket.close();
  });

  it("gives a seat's words and cards to its phone only", async () => {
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

  it("closes a revoked device's socket and stops its phones", async () => {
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
