// Guests (D-054) through the gateway against a real Postgres: any member adds one on any domain,
// and a guest is refused everything not made for them. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { validateGuestCreated, validateLinesPage, validateMember } from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { GUESTS_PER_PERSON } from "../src/gateway/company.ts";
import { LINE_READS_PER_WINDOW } from "../src/gateway/me.ts";
import { memoryRateLimiter, rateKey } from "../src/gateway/ratelimit.ts";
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
  const limiter = memoryRateLimiter();
  const tokenFor = (scope: Scope) =>
    signToken({ ...scope, role: "member" }, KEY, "sa-east-1", "dev");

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
      people: storagePeople(storage, "sa-east-1"),
      slow: {
        storage,
        queue: { publish: async () => {}, subscribe: async () => {}, close: async () => {} },
      },
      limiter,
      pageSize: 2,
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

  it("read their own kept sentences, and nobody else's (D-091)", async () => {
    const invite = async (by: Scope, email: string) => {
      const made = await call("POST", "/company/guests", by, person(email));
      return { company_id: by.company_id, user_id: made.body.user_id as string };
    };
    const reader = await invite(member, "reader@outside.test");
    const other = await invite(member, "other@outside.test");
    const globex = await createCompany(urlFor(database), {
      name: "globex",
      plan: "team",
      region: "sa-east-1",
      domains: ["globex.test"],
      admin: person("boss@globex.test"),
    });
    const abroad = await invite(globex, "abroad@elsewhere.test");

    const DAY = 86_400_000;
    /** A sentence recognised as theirs, said `ago` milliseconds ago. */
    const say = async (who: Scope, text: string, ago: number) => {
      const segment_id = newUuid();
      const ended_at = Date.now() - ago;
      await storage.forVoice(who).consent("v1");
      const kept = await storage.forUser(who).saveSentence(newUuid(), {
        segment_id,
        source: "system",
        recognised: true,
        user_id: who.user_id,
        text,
        language: "en",
        started_at: ended_at - 1000,
        ended_at,
        asr_confidence: 0.9,
      });
      expect(kept).toBe("stored");
      return segment_id;
    };
    const empty = await call("GET", "/me/lines", reader);
    expect(empty).toEqual({ status: 200, body: { items: [], next_cursor: null } });
    const oldest = await say(reader, "one", 3 * DAY);
    const newest = await say(reader, "three", 1000);
    const middle = await say(reader, "two", DAY);
    await say(reader, "expired", 31 * DAY);
    const theirs = await say(other, "other's", 2000);
    const foreign = await say(abroad, "abroad's", 2000);
    await say(member, "a member's", 2000);

    const idsOf = (body: { items: { segment_id: string }[] }) =>
      body.items.map((line) => line.segment_id);
    const first = await call("GET", "/me/lines", reader);
    expect(first.status).toBe(200);
    expect(validateLinesPage(first.body)).toBe(true);
    expect(idsOf(first.body)).toEqual([newest, middle]);
    const [line] = first.body.items;
    expect(line).toMatchObject({ text: "three", language: "en", meeting_id: null });
    expect(Date.parse(line.expires_at) - Date.parse(line.at)).toBe(30 * DAY);
    const rest = await call("GET", `/me/lines?cursor=${first.body.next_cursor}`, reader);
    expect(validateLinesPage(rest.body)).toBe(true);
    expect(idsOf(rest.body)).toEqual([oldest]);
    expect(rest.body.next_cursor).toBeNull();
    expect((await call("GET", "/me/lines?cursor=nonsense", reader)).status).toBe(400);

    expect(idsOf((await call("GET", "/me/lines", other)).body)).toEqual([theirs]);
    expect(idsOf((await call("GET", "/me/lines", abroad)).body)).toEqual([foreign]);
    // Somebody else's cursor opens nothing of theirs.
    const borrowed = await call("GET", `/me/lines?cursor=${first.body.next_cursor}`, other);
    expect(borrowed.body.items).toEqual([]);

    // Members and admins are refused, by the route and by the database.
    for (const who of [member, admin]) {
      expect((await call("GET", "/me/lines", who)).status).toBe(403);
      expect(await storage.forUser(who).guestLines()).toEqual([]);
    }
    // A guest's id under another company is nobody, and sees nothing.
    const crossed = { company_id: globex.company_id, user_id: reader.user_id };
    expect((await call("GET", "/me/lines", crossed)).status).toBe(401);
    expect(await storage.forUser(crossed).guestLines()).toEqual([]);
    // Row-level security: asked for by id, as the application's role, nothing comes back.
    const client = new pg.Client({ connectionString: urlFor(database, login) });
    await client.connect();
    try {
      for (const who of [other, abroad, admin]) {
        await client.query(
          "SELECT set_config('app.company_id', $1, false), set_config('app.user_id', $2, false)",
          [who.company_id, who.user_id],
        );
        const found = await client.query("SELECT 1 FROM utterances WHERE id = $1", [newest]);
        expect(found.rowCount).toBe(0);
      }
    } finally {
      await client.end();
    }

    const key = rateKey(KEY, "lines", other.user_id);
    for (let n = 0; n < LINE_READS_PER_WINDOW; n++) await limiter.take(key, LINE_READS_PER_WINDOW);
    expect((await call("GET", "/me/lines", other)).status).toBe(429);
    expect((await call("GET", "/me/lines", reader)).status).toBe(200);

    // A data-only session opens export and deletion, not this: active or deactivated.
    const dataOnly = async () => {
      const token = signToken({ ...reader, role: "guest" }, KEY, "sa-east-1", "dev", 600, "data");
      const headers = { authorization: `Bearer ${token}` };
      return (await fetch(`${gateway.base}/v1/me/lines`, { headers })).status;
    };
    expect(await dataOnly()).toBe(401);
    await storage.forCompany(admin).updateMember(reader.user_id, { status: "deactivated" });
    expect(await dataOnly()).toBe(401);
    expect((await call("GET", "/me/lines", reader)).status).toBe(401);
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

  it("have sentences and cards kept at most 30 days (D-015)", async () => {
    const retention = (days: number) =>
      query(
        urlFor(database),
        `UPDATE companies SET settings = settings || '{"retention_days": ${days}}'`,
      );
    await storage.forVoice(guest).consent("v1");
    await storage.forVoice(member).consent("v1");
    /** The days a recognised sentence and a card of this person are kept; null when not stored. */
    const kept = async (who: Scope) => {
      const repo = storage.forUser(who);
      const [segment_id, session_id, intervention_id] = [newUuid(), newUuid(), newUuid()];
      const now = Date.now();
      const sentence = await repo.saveSentence(session_id, {
        segment_id,
        source: "system",
        recognised: true,
        user_id: who.user_id,
        text: "I need to adiar.",
        language: "en",
        started_at: now - 1000,
        ended_at: now,
        asr_confidence: 0.9,
      });
      const card = await repo.saveIntervention({
        intervention_id,
        session_id,
        segment_id,
        kind: "word_hint",
        signal: "code_switch",
        target_user_id: who.user_id,
        expression: "postpone",
        meaning: "adiar",
        plain: null,
        card: null,
        tier: 1,
        latency_ms: 5,
        shown: true,
        dropped_reason: null,
        created_at: new Date(now).toISOString(),
      });
      if (sentence === "not_stored" && card === "not_stored") return null;
      const found = await query(
        urlFor(database),
        `SELECT round(extract(epoch FROM u.expires_at - u.ended_at) / 86400)::int AS sentence,
                round(extract(epoch FROM i.expires_at - i.created_at) / 86400)::int AS card
           FROM utterances u JOIN interventions i ON i.segment_id = u.id
          WHERE u.id = '${segment_id}'`,
      );
      return found.rows[0];
    };
    await retention(90);
    expect(await kept(guest)).toEqual({ sentence: 30, card: 30 });
    expect(await kept(member)).toEqual({ sentence: 90, card: 90 });
    // A shorter company setting still wins.
    await retention(10);
    expect(await kept(guest)).toEqual({ sentence: 10, card: 10 });
    await retention(0);
    expect(await kept(guest)).toBeNull();
    await retention(30);
  });

  it("have older rows cut to 30 days by the upgrade", async () => {
    const old = `${database}_up`;
    await query(adminUrl as string, `CREATE DATABASE ${old}`);
    try {
      await migrate(urlFor(old), { until: "0023_sso_flows.sql" });
      const company = newUuid();
      await query(
        urlFor(old),
        `INSERT INTO companies (id, name, plan, region) VALUES ('${company}', 'c', 'pilot', 'r')`,
      );
      for (const role of ["guest", "member"]) {
        const id = newUuid();
        await query(
          urlFor(old),
          `INSERT INTO users (company_id, id, email, display_name, native_language,
             learning_language, role)
           VALUES ('${company}', '${id}', '${role}@test.invalid', 'p', 'pt-BR', 'en', '${role}')`,
        );
        // Unexpired, as the rows in question are: one over the cap and one under it.
        for (const days of [60, 10]) {
          await query(
            urlFor(old),
            `INSERT INTO utterances (company_id, id, session_id, user_id, text, language,
               started_at, ended_at, expires_at, mode)
             VALUES ('${company}', '${newUuid()}', '${newUuid()}', '${id}', '${role}', 'en',
               now(), now(), now() + interval '${days} days', 'meeting')`,
          );
          await query(
            urlFor(old),
            `INSERT INTO interventions (company_id, id, session_id, segment_id, kind,
               target_user_id, expression, tier, latency_ms, shown, created_at, expires_at)
             VALUES ('${company}', '${newUuid()}', '${newUuid()}', '${newUuid()}', 'word_hint',
               '${id}', '${role}', 1, 1, false, now(), now() + interval '${days} days')`,
          );
        }
      }
      expect(await migrate(urlFor(old))).toContain("0024_guest_retention.sql");
      for (const [table, from, who] of [
        ["utterances", "ended_at", "text"],
        ["interventions", "created_at", "expression"],
      ]) {
        const found = await query(
          urlFor(old),
          `SELECT ${who} AS role,
                  round(extract(epoch FROM expires_at - ${from}) / 86400)::int AS days
             FROM ${table} ORDER BY 1, 2`,
        );
        expect(found.rows).toEqual([
          { role: "guest", days: 10 },
          { role: "guest", days: 30 },
          { role: "member", days: 10 },
          { role: "member", days: 60 },
        ]);
      }
    } finally {
      await query(adminUrl as string, `DROP DATABASE IF EXISTS ${old} WITH (FORCE)`);
    }
  }, 30_000);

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
