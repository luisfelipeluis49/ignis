// Rooms and room devices (D-061) over HTTP, against a real Postgres. Same setup as
// company.test.ts. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type Room,
  validateDevicePaired,
  validateDeviceToken,
  validateRoom,
  validateRoomsList,
} from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { newCode, normalCode } from "../src/codes.ts";
import { authenticateDevice, storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import { TOKENS_PER_IP } from "../src/gateway/rooms.ts";
import { webAppPath } from "../src/gateway/signin.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany, registerRoomUnit } from "../src/storage/operator.ts";
import { type Gateway, KEY, refused, startGateway } from "./helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_rooms_${suffix}`;
const login = `ignis_test_rooms_app_${suffix}`;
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
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

describe("codes", () => {
  it("are long, and read back however they are typed", () => {
    const code = newCode();
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(normalCode(` ${code.toLowerCase().replaceAll("-", " ")} `)).toBe(code);
    expect(normalCode("oil0")).toBe("0110");
  });

  it("lets the web app call the admin routes, and not the device's", () => {
    for (const path of ["/v1/rooms", "/v1/rooms/x", "/v1/devices/room/pair", "/v1/devices/x"])
      expect(webAppPath(path)).toBe(true);
    expect(webAppPath("/v1/devices/room/token")).toBe(false);
  });
});

describe.skipIf(!enabled)("rooms and room devices", () => {
  let storage: Storage;
  let gateway: Gateway;
  /** Admin and member of one company, admin of another. */
  const tokens = { admin: "", member: "", other: "" };
  let admin: Scope;
  let member: Scope;
  let other: Scope;
  /** Everything that must never be logged. */
  const secrets: string[] = [];

  const tokenFor = (scope: Scope) => signToken({ ...scope, role: "member" }, KEY);

  async function call<T = Record<string, string>>(
    method: string,
    path: string,
    auth: string | null,
    body?: unknown,
    ip?: string,
  ) {
    const response = await fetch(`${gateway.base}/v1${path}`, {
      method,
      headers: {
        ...(auth ? { authorization: `Bearer ${auth}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        "x-forwarded-for": ip ?? newUuid(),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as T };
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

  const room = async (name = "Sala") => {
    const made = await call<Room>("POST", "/rooms", tokens.admin, { name });
    expect(made.status).toBe(201);
    expect(validateRoom(made.body)).toBe(true);
    secrets.push(made.body.join_code);
    return made.body;
  };

  const unit = async (reissue?: "code" | "secret", serial = `IGN-${newUuid()}`) => {
    const made = await registerRoomUnit(urlFor(database), serial, reissue);
    secrets.push(made.serial, made.pairing_code, ...(made.secret ? [made.secret] : []));
    return made;
  };

  const pair = (room_id: string, pairing_code: string, auth = tokens.admin) =>
    call("POST", "/devices/room/pair", auth, { room_id, pairing_code });

  const deviceToken = (serial: string, secret = "", ip?: string) =>
    call("POST", "/devices/room/token", null, { serial, secret }, ip);

  /** A room with a paired device and its token. */
  const paired = async () => {
    const [made, device] = [await room(), await unit()];
    const joined = await pair(made.room_id, device.pairing_code);
    expect(joined.status).toBe(201);
    expect(validateDevicePaired(joined.body)).toBe(true);
    const issued = await deviceToken(device.serial, device.secret);
    expect(issued.status).toBe(200);
    expect(validateDeviceToken(issued.body)).toBe(true);
    const token = issued.body.device_token as string;
    secrets.push(token);
    return {
      ...device,
      secret: device.secret as string,
      room_id: made.room_id,
      device_id: joined.body.device_id as string,
      token,
    };
  };

  const identity = (token: string) => authenticateDevice(`Bearer ${token}`, storage.devices);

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
    other = await company("globex");
    const added = await storage.forCompany(admin).addMember({
      email: "ana@acme.test",
      display_name: "Ana",
      role: "member",
      native_language: "pt-BR",
      learning_language: "en",
    });
    member = { company_id: admin.company_id, user_id: added.user_id };
    Object.assign(tokens, {
      admin: tokenFor(admin),
      member: tokenFor(member),
      other: tokenFor(other),
    });
    gateway = await startGateway("dev", undefined, {
      people: storagePeople(storage),
      slow: {
        storage,
        queue: { publish: async () => {}, subscribe: async () => {}, close: async () => {} },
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

  it("makes, lists and changes rooms", async () => {
    const made = await room("  Ipê ");
    expect(made).toMatchObject({
      name: "Ipê",
      profile: "team",
      interpreter_allowed: true,
      greeting_on: false,
      device_id: null,
    });
    const patch = (body: unknown) =>
      call<Room>("PATCH", `/rooms/${made.room_id}`, tokens.admin, body);
    expect((await patch({ interpreter_allowed: false })).body.interpreter_allowed).toBe(false);
    // Only what is sent changes.
    expect((await patch({ profile: "boardroom", name: "B" })).body).toMatchObject({
      name: "B",
      profile: "boardroom",
      interpreter_allowed: false,
      greeting_on: false,
    });
    const listed = await call<{ items: Room[] }>("GET", "/rooms", tokens.admin);
    expect(validateRoomsList(listed.body)).toBe(true);
    expect(listed.body.items.map((r) => r.room_id)).toContain(made.room_id);
    expect((await call("POST", "/rooms", tokens.admin, { name: "  " })).status).toBe(422);
    expect((await patch({ join_code: "x" })).status).toBe(422);
  });

  it("keeps companies apart", async () => {
    const mine = await paired();
    const spare = await unit();
    const theirs = tokens.other;
    expect((await call<{ items: Room[] }>("GET", "/rooms", theirs)).body.items).toEqual([]);
    const patch = await call("PATCH", `/rooms/${mine.room_id}`, theirs, { name: "x" });
    expect(patch.status).toBe(404);
    expect((await pair(mine.room_id, spare.pairing_code, theirs)).status).toBe(404);
    expect((await call("DELETE", `/devices/${mine.device_id}`, theirs)).status).toBe(404);
    expect(await identity(mine.token)).toMatchObject({
      company_id: admin.company_id,
      room_id: mine.room_id,
    });
    // The code was not spent on the other company's try.
    expect((await pair((await room()).room_id, spare.pairing_code)).status).toBe(201);
  });

  it("refuses members every admin route, in the database too", async () => {
    const mine = await paired();
    const spare = await unit();
    for (const [method, path, body] of [
      ["POST", "/rooms", { name: "x" }],
      ["GET", "/rooms", undefined],
      ["PATCH", `/rooms/${mine.room_id}`, { name: "x" }],
      ["POST", "/devices/room/pair", { room_id: mine.room_id, pairing_code: spare.pairing_code }],
      ["DELETE", `/devices/${mine.device_id}`, undefined],
    ] as const)
      expect((await call(method, path, tokens.member, body)).status).toBe(403);
    await expect(storage.forRooms(member).list()).rejects.toMatchObject({ code: "forbidden" });

    const client = new pg.Client({ connectionString: urlFor(database, login) });
    await client.connect();
    try {
      const as = async (scope: Scope, sql: string, values: string[] = []) => {
        await client.query(
          "SELECT set_config('app.company_id', $1, false), set_config('app.user_id', $2, false)",
          [scope.company_id, scope.user_id],
        );
        return client.query(sql, values);
      };
      const denied = { code: "42501" };
      const id = [mine.device_id];
      await expect(as(member, "SELECT ignis_revoke_device($1)", id)).rejects.toMatchObject(denied);
      await expect(
        as(member, "SELECT ignis_pair_room($1, '', gen_random_uuid())", [mine.room_id]),
      ).rejects.toMatchObject(denied);
      expect((await as(member, "UPDATE rooms SET name = 'x'")).rowCount).toBe(0);
      expect((await as(other, "SELECT * FROM rooms")).rows).toEqual([]);
      // Not even an admin's own connection reads units and tokens, or moves a device.
      await expect(as(admin, "SELECT ignis_unpair($1)", id)).rejects.toMatchObject(denied);
      for (const sql of [
        "SELECT * FROM room_units",
        "SELECT * FROM device_tokens",
        "UPDATE rooms SET device_id = NULL",
      ])
        await expect(as(admin, sql)).rejects.toMatchObject(denied);
    } finally {
      await client.end();
    }
  });

  it("spends a pairing code once, and gives a room one device", async () => {
    const [first, second] = [await room(), await room()];
    const [a, b] = [await unit(), await unit()];
    // The same 404 before pairing, for a wrong secret and for an unknown serial.
    const before = await deviceToken(a.serial, a.secret);
    expect(before.status).toBe(404);
    expect(await deviceToken("IGN-NOBODY", a.secret)).toEqual(before);
    expect((await pair(first.room_id, newCode())).status).toBe(404);
    expect((await pair(first.room_id, a.pairing_code.toLowerCase())).status).toBe(201);
    expect(await deviceToken(a.serial, "wrong")).toEqual(before);
    expect((await pair(second.room_id, a.pairing_code)).status).toBe(404);
    expect((await pair(first.room_id, b.pairing_code)).status).toBe(409);
    expect((await pair(second.room_id, b.pairing_code)).status).toBe(201);
  });

  it("gives a device no person's rights", async () => {
    const mine = await paired();
    expect(await identity(mine.token)).toEqual({
      company_id: admin.company_id,
      device_id: mine.device_id,
      room_id: mine.room_id,
    });
    for (const [method, path] of [
      ["GET", "/me"],
      ["GET", "/me/words"],
      ["GET", "/me/reports"],
      ["GET", "/company/members"],
      ["GET", "/rooms"],
      ["DELETE", `/devices/${mine.device_id}`],
      ["POST", "/me/practice"],
    ] as const)
      expect((await call(method, path, mine.token)).status).not.toBeLessThan(400);
    expect((await call("POST", `/rooms/${newCode()}/join`, mine.token)).status).toBe(401);
    // A device reaches no session but its own.
    const person = await call("POST", "/sessions", tokens.member);
    const stream = `${gateway.base.replace("http", "ws")}/v1/stream?session=${person.body.session_id}`;
    expect(await refused(stream, mine.token)).toBe(404);
    // A person's token is no device's.
    expect(await identity(tokens.admin)).toBeNull();
    // A new token ends the one before.
    const again = await deviceToken(mine.serial, mine.secret);
    const next = again.body.device_token as string;
    secrets.push(next);
    expect(await identity(mine.token)).toBeNull();
    expect(await identity(next)).not.toBeNull();
    await query(urlFor(database), "UPDATE device_tokens SET expires_at = now()");
    expect(await identity(next)).toBeNull();
  });

  it("revokes a device at once, until the operator reissues it", async () => {
    const mine = await paired();
    expect((await call("DELETE", `/devices/${mine.device_id}`, tokens.admin)).status).toBe(204);
    expect(await identity(mine.token)).toBeNull();
    expect((await deviceToken(mine.serial, mine.secret)).status).toBe(404);
    expect((await call("DELETE", `/devices/${mine.device_id}`, tokens.admin)).status).toBe(404);
    expect((await pair(mine.room_id, mine.pairing_code)).status).toBe(404);

    const next = await unit("code", mine.serial);
    expect(next.secret).toBeUndefined();
    expect((await pair(mine.room_id, next.pairing_code)).status).toBe(201);
    const issued = await deviceToken(mine.serial, mine.secret);
    expect(issued.status).toBe(200);
    // Reissuing a paired unit unpairs it.
    const replaced = await unit("secret", mine.serial);
    expect(await identity(issued.body.device_token as string)).toBeNull();
    expect((await pair(mine.room_id, replaced.pairing_code)).status).toBe(201);
    expect((await deviceToken(mine.serial, mine.secret)).status).toBe(404);
    expect((await deviceToken(mine.serial, replaced.secret)).status).toBe(200);
    await expect(unit(undefined, mine.serial)).rejects.toMatchObject({ code: "23505" });
    await expect(unit("code", "IGN-NOBODY")).rejects.toMatchObject({ code: "unknown_serial" });
  });

  it("limits guessing by address, without locking a device out", async () => {
    const mine = await paired();
    // Guesses at one serial from many addresses never shut its device out.
    for (let i = 0; i < TOKENS_PER_IP; i++)
      expect((await deviceToken(mine.serial, `guess-${i}`)).status).toBe(404);
    expect((await deviceToken(mine.serial, mine.secret)).status).toBe(200);
    const ip = "203.0.113.9";
    for (let i = 0; i < TOKENS_PER_IP; i++)
      expect((await deviceToken(`IGN-GUESS-${i}`, "x", ip)).status).toBe(404);
    expect((await deviceToken(mine.serial, mine.secret, ip)).status).toBe(429);

    let status = 0;
    for (let i = 0; i < 40 && status !== 429; i++)
      status = (await pair(mine.room_id, newCode())).status;
    expect(status).toBe(429);
  });

  it("logs no serial, secret, code or token", () => {
    const logged = gateway.logs.join("\n");
    expect(logged).toContain("/v1/devices/room/token");
    expect(secrets.length).toBeGreaterThan(10);
    for (const secret of secrets) expect(logged).not.toContain(secret);
  });
});
