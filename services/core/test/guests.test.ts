// Guests (D-054) through the gateway against a real Postgres: any member adds one on any domain,
// and a guest is refused everything not made for them. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { validateGuestCreated, validateMember } from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { GUESTS_PER_PERSON } from "../src/gateway/company.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { addMember, createCompany } from "../src/storage/operator.ts";
import { type Gateway, KEY, startGateway } from "./helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_guests_${suffix}`;
const login = `ignis_test_guests_app_${suffix}`;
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

const person = (email: string) => ({
  email,
  display_name: "Gil",
  native_language: "en" as const,
  learning_language: "pt-BR" as const,
});

describe.skipIf(!enabled)("guests", () => {
  let storage: Storage;
  let gateway: Gateway;
  let admin: Scope;
  let member: Scope;
  let guest: Scope;
  const tokenFor = (scope: Scope) => signToken({ ...scope, role: "member" }, KEY);

  async function call(method: string, path: string, scope: Scope, body?: unknown) {
    const response = await fetch(`${gateway.base}/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${tokenFor(scope)}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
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
    admin = await createCompany(urlFor(database), {
      name: "acme",
      plan: "team",
      region: "sa-east-1",
      domains: ["acme.test"],
      admin: { ...person("boss@acme.test"), display_name: "Boss" },
    });
    const added = await storage
      .forCompany(admin)
      .addMember({ ...person("ana@acme.test"), role: "member" });
    member = { company_id: admin.company_id, user_id: added.user_id };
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

  it("are added by any member, on any domain", async () => {
    const made = await call("POST", "/company/guests", member, person("Gil@Outside.test"));
    expect(made.status).toBe(201);
    expect(validateGuestCreated(made.body)).toBe(true);
    guest = { company_id: admin.company_id, user_id: made.body.user_id };
    expect(await storage.forCompany(guest).account()).toMatchObject({
      role: "guest",
      email: "gil@outside.test",
      status: "active",
    });
    // An address in use, a guest's or a member's: the same reply, and nothing made (D-066).
    for (const taken of ["gil@outside.test", "boss@acme.test"]) {
      const again = await call("POST", "/company/guests", member, person(taken));
      expect(again.status).toBe(201);
      expect(Object.keys(again.body)).toEqual(Object.keys(made.body));
      expect(validateGuestCreated(again.body)).toBe(true);
      expect(await storage.forCompany(member).colleagues([again.body.user_id])).toEqual([]);
    }
    expect(await storage.forCompany(admin).account()).toMatchObject({ role: "admin" });
    expect((await call("POST", "/company/guests", member, person("not an address"))).status).toBe(
      422,
    );
    // A member address outside the domains is still only the operator's to add (D-047).
    const body = { ...person("x@outside.test"), role: "member" };
    expect((await call("POST", "/company/members", admin, body)).status).toBe(422);
  });

  it("are refused every other route", async () => {
    const id = newUuid();
    const routes: [string, string, unknown?][] = [
      ["PATCH", "/me", { display_name: "x" }],
      ["GET", "/me/words"],
      ["GET", "/me/reports"],
      ["GET", `/me/reports/${id}`],
      ["GET", "/me/digest?week=2026-W47"],
      ["GET", "/me/integrations"],
      ["POST", "/me/integrations/google/connect"],
      ["DELETE", "/me/integrations/google"],
      ["GET", "/company/members"],
      ["POST", "/company/members", { ...person("y@acme.test"), role: "member" }],
      ["PATCH", `/company/members/${id}`, { status: "deactivated" }],
      ["POST", "/company/guests", person("z@outside.test")],
      ["GET", "/company/settings"],
      ["PUT", "/company/settings", {}],
      ["GET", "/company/terms"],
      ["POST", "/company/terms", {}],
      ["POST", `/company/terms/${id}/approve`],
      ["GET", "/integrations"],
      ["POST", "/integrations/slack/connect"],
      ["DELETE", "/integrations/slack"],
      ["GET", "/rooms"],
      ["POST", "/rooms", { name: "x" }],
      ["PATCH", `/rooms/${id}`, {}],
      ["POST", "/devices/room/pair", { room_id: id, pairing_code: "x" }],
      ["DELETE", `/devices/${id}`],
      ["POST", "/rooms/ABCD/join", {}],
      ["POST", "/sessions"],
      ["POST", `/sessions/${id}/stop`],
    ];
    for (const [method, path, body] of routes) {
      const { status } = await call(method, path, guest, body);
      expect([method, path, status]).toEqual([method, path, 401]);
    }
    // Only who they are.
    expect((await call("GET", "/me", guest)).body).toMatchObject({ role: "guest" });
  });

  it("are refused by the database too, and are nobody's colleague", async () => {
    const repo = storage.forCompany(guest);
    expect(await repo.approvedTerms()).toEqual([]);
    await expect(
      repo.meetingFor({ calendar_event_id: null, profile: "team", language_pair: "en__pt-BR" }),
    ).rejects.toThrow();
    await expect(repo.addGuest(person("w@outside.test"))).rejects.toThrow("not allowed");
    expect(await storage.forCompany(member).colleaguesByEmail(["gil@outside.test"])).toEqual([]);
    expect(await storage.forCompany(member).colleagues([guest.user_id])).toEqual([]);
  });

  it("do not become members on an outside address", async () => {
    const changed = await call("PATCH", `/company/members/${guest.user_id}`, admin, {
      role: "member",
    });
    expect(changed.status).toBe(422);
  });

  it("give way to the company that owns their address (D-066)", async () => {
    const other = await createCompany(urlFor(database), {
      name: "outside",
      plan: "team",
      region: "sa-east-1",
      domains: ["outside.test"],
      admin: person("root@outside.test"),
    });
    const invited = async (email: string) => {
      const made = await storage.forCompany(member).addGuest(person(email));
      const scope = { company_id: admin.company_id, user_id: made.user_id };
      await storage.forVoice(scope).consent("v");
      await storage.forVoice(scope).enrol({
        embedding: Buffer.alloc(8),
        model: "tone",
        version: "v",
      });
      await storage.forUser(scope).saveSentence(newUuid(), {
        segment_id: newUuid(),
        source: "mic",
        user_id: scope.user_id,
        text: "hello",
        language: "en",
        started_at: Date.now() - 1000,
        ended_at: Date.now(),
        asr_confidence: 1,
      });
      return scope;
    };
    const left = async (user_id: string) => {
      let total = 0;
      for (const [table, column] of [
        ["users", "id"],
        ["utterances", "user_id"],
        ["consents", "user_id"],
        ["voiceprints", "user_id"],
      ])
        total += (
          await query(urlFor(database), `SELECT 1 FROM ${table} WHERE ${column} = '${user_id}'`)
        ).rows.length;
      return total;
    };
    const first = await invited("pat@outside.test");
    const second = await invited("sam@outside.test");
    expect(await left(first.user_id)).toBe(4);
    // A company that does not own the domain cannot take a guest's place.
    const body = { ...person("pat@outside.test"), role: "member" };
    expect((await call("POST", "/company/members", admin, body)).status).toBe(422);
    await expect(
      addMember(urlFor(database), (await acmeLike()).company_id, {
        ...person("pat@outside.test"),
        role: "member",
      }),
    ).rejects.toThrow();
    expect(await left(first.user_id)).toBe(4);

    // The owner's admin: the same reply as for any new member, and the guest is gone.
    const added = await call("POST", "/company/members", other, body);
    expect(added.status).toBe(201);
    expect(validateMember(added.body)).toBe(true);
    expect(await left(first.user_id)).toBe(0);

    // The operator script of the owning company too.
    const logged: unknown[] = [];
    await addMember(
      urlFor(database),
      other.company_id,
      { ...person("sam@outside.test"), role: "member" },
      (event, fields) => logged.push({ event, ...fields }),
    );
    expect(await left(second.user_id)).toBe(0);
    // Ids and a count, nothing of the person.
    expect(logged).toEqual([{ event: "guests_released", company_id: other.company_id, count: 1 }]);

    // A member elsewhere is not a guest: still taken.
    const third = { ...person("ana@acme.test"), role: "member" as const };
    await expect(addMember(urlFor(database), other.company_id, third)).rejects.toThrow();
    // The application cannot name a company to release in.
    const direct = new pg.Client({ connectionString: urlFor(database, login) });
    await direct.connect();
    await expect(
      direct.query("SELECT ignis_release_guest($1, $2)", [other.company_id, "x@outside.test"]),
    ).rejects.toThrow("permission denied");
    await direct.end();
  });

  /** A company that owns neither address. */
  const acmeLike = () =>
    createCompany(urlFor(database), {
      name: "third",
      plan: "team",
      region: "sa-east-1",
      domains: ["third.test"],
      admin: person("root@third.test"),
    });

  it("are limited per person", async () => {
    let last = 0;
    for (let i = 0; i <= GUESTS_PER_PERSON; i++)
      last = (await call("POST", "/company/guests", admin, person(`g${i}@outside.test`))).status;
    expect(last).toBe(429);
  });
});
