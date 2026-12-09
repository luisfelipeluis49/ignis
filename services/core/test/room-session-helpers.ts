import { expect } from "bun:test";
import {
  type ClientMessage,
  type Room,
  type ServerEvent,
  validateMeetingSessionCreated,
} from "@ignis/contracts";
import OpusScript from "opusscript";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import { LIVE_MS } from "../src/gateway/seats.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { newUuid, openStorage, type Scope } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany, registerRoomUnit } from "../src/storage/operator.ts";
import { AskedWordAudio } from "../src/tts/cache.ts";
import { FakeTts } from "../src/tts/fake.ts";
import type { Job } from "../src/workers/queue.ts";
import { admitted, Client, KEY, START, startGateway } from "./helpers.ts";

export const adminUrl = process.env.DATABASE_URL;
export const roomSessionEnabled = Boolean(adminUrl) || process.env.CI === "true";
const PASSWORD = "ignis_test_only";

export const PHONE: ClientMessage = {
  ...(START([]) as object),
  profile: "boardroom",
} as ClientMessage;
export const DEVICE = { ...(START([]) as object), sources: ["room"] } as ClientMessage;
export const SENTENCE = "I need to adiar my meeting tomorrow";
export const PORTUGUESE = "Nós vamos enviar o relatório para o cliente";
export const ENGLISH = "We are going to send the report to the client";
export const PRIVATE: ServerEvent["type"][] = ["card.shown", "transcript.line", "suggestion.shown"];
/** Longer than what counts as the live voice. */
export const PAUSE = LIVE_MS + 100;
/** How long a join waits for the button here. */
export const WAIT = 1500;

export const types = (client: Client) => client.events.map((event) => event.type);

/** 20 ms packets of a loud tone. */
export function tone(count: number): Uint8Array[] {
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

export const tokenFor = (scope: Scope) =>
  signToken({ ...scope, role: "member" }, KEY, "sa-east-1", "dev");

export async function createRoomSessionHarness(prefix: string) {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_test_roomses_${prefix}_${suffix}`;
  const login = `ignis_test_roomses_app_${prefix}_${suffix}`;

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

  expect(Boolean(adminUrl), "DATABASE_URL must be set in CI").toBe(true);
  await query(adminUrl as string, `CREATE DATABASE ${database}`);
  await migrate(urlFor(database));
  await query(
    adminUrl as string,
    `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
  );
  const storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });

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

  const admin = await company("acme");
  const outsider = await company("globex");
  const people: Record<string, Scope> = {};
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

  const jobs: Job[] = [];
  const model = new ScriptedModel([{ text: PORTUGUESE, translate: { answer: ENGLISH } }]);
  const gateway = await startGateway("dev", undefined, {
    people: storagePeople(storage, "sa-east-1"),
    slow: {
      storage,
      queue: {
        publish: async (job) => void jobs.push(job),
        subscribe: async () => {},
        close: async () => {},
      },
    },
    limiter: memoryRateLimiter(),
    joinWaitMs: WAIT,
    model,
    speech: new AskedWordAudio(new FakeTts(() => {}), { en: "fake", "pt-BR": "fake" }),
  });

  /** Everything that must never be logged. */
  const secrets: string[] = [];
  /** The device now on each room, by join code: its button lets phones in. */
  const doors = new Map<string, Client>();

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
    const { join_code } = made as { join_code?: string };
    if (join_code) doors.set(join_code, client);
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
    const asking = call("POST", `/rooms/${code.toLowerCase()}/join`, auth, {});
    const joined = await admitted(doors.get(code) as Client, asking);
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

  return {
    database,
    urlFor,
    query,
    storage,
    gateway,
    jobs,
    model,
    admin,
    outsider,
    people,
    secrets,
    call,
    room,
    startDevice,
    join,
    claim,
    close: async () => {
      await gateway?.close();
      await storage?.close();
      if (!adminUrl) return;
      await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
    },
  };
}

export type RoomSessionHarness = Awaited<ReturnType<typeof createRoomSessionHarness>>;
