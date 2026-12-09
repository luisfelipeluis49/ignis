// Guest data access (D-091), retention upgrade migration, and domain release (D-066) against a
// real Postgres. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { validateLinesPage, validateMember } from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { LINE_READS_PER_WINDOW } from "../src/gateway/me.ts";
import { rateKey } from "../src/gateway/ratelimit.ts";
import { newUuid, type Scope } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { addMember, createCompany } from "../src/storage/operator.ts";
import { adminUrl, createGuestsDb, enabled, person, query } from "./guests-helpers.ts";
import { KEY } from "./helpers.ts";

describe.skipIf(!enabled)("guests data and ownership", () => {
  const ctx = createGuestsDb("data");

  beforeAll(() => ctx.init());
  afterAll(() => ctx.cleanup());

  it("read their own kept sentences, and nobody else's (D-091)", async () => {
    const invite = async (by: Scope, email: string) => {
      const made = await ctx.call("POST", "/company/guests", by, person(email));
      return { company_id: by.company_id, user_id: made.body.user_id as string };
    };
    const reader = await invite(ctx.member, "reader@outside.test");
    const other = await invite(ctx.member, "other@outside.test");
    const globex = await createCompany(ctx.urlFor(ctx.database), {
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
      await ctx.storage.forVoice(who).consent("v1");
      const kept = await ctx.storage.forUser(who).saveSentence(newUuid(), {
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
    const empty = await ctx.call("GET", "/me/lines", reader);
    expect(empty).toEqual({ status: 200, body: { items: [], next_cursor: null } });
    const oldest = await say(reader, "one", 3 * DAY);
    const newest = await say(reader, "three", 1000);
    const middle = await say(reader, "two", DAY);
    await say(reader, "expired", 31 * DAY);
    const theirs = await say(other, "other's", 2000);
    const foreign = await say(abroad, "abroad's", 2000);
    await say(ctx.member, "a member's", 2000);

    const idsOf = (body: { items: { segment_id: string }[] }) =>
      body.items.map((line) => line.segment_id);
    const first = await ctx.call("GET", "/me/lines", reader);
    expect(first.status).toBe(200);
    expect(validateLinesPage(first.body)).toBe(true);
    expect(idsOf(first.body)).toEqual([newest, middle]);
    const [line] = first.body.items;
    expect(line).toMatchObject({ text: "three", language: "en", meeting_id: null });
    expect(Date.parse(line.expires_at) - Date.parse(line.at)).toBe(30 * DAY);
    const rest = await ctx.call("GET", `/me/lines?cursor=${first.body.next_cursor}`, reader);
    expect(validateLinesPage(rest.body)).toBe(true);
    expect(idsOf(rest.body)).toEqual([oldest]);
    expect(rest.body.next_cursor).toBeNull();
    expect((await ctx.call("GET", "/me/lines?cursor=nonsense", reader)).status).toBe(400);

    expect(idsOf((await ctx.call("GET", "/me/lines", other)).body)).toEqual([theirs]);
    expect(idsOf((await ctx.call("GET", "/me/lines", abroad)).body)).toEqual([foreign]);
    // Somebody else's cursor opens nothing of theirs.
    const borrowed = await ctx.call("GET", `/me/lines?cursor=${first.body.next_cursor}`, other);
    expect(borrowed.body.items).toEqual([]);

    // Members and admins are refused, by the route and by the database.
    for (const who of [ctx.member, ctx.admin]) {
      expect((await ctx.call("GET", "/me/lines", who)).status).toBe(403);
      expect(await ctx.storage.forUser(who).guestLines()).toEqual([]);
    }
    // A guest's id under another company is nobody, and sees nothing.
    const crossed = { company_id: globex.company_id, user_id: reader.user_id };
    expect((await ctx.call("GET", "/me/lines", crossed)).status).toBe(401);
    expect(await ctx.storage.forUser(crossed).guestLines()).toEqual([]);
    // Row-level security: asked for by id, as the application's role, nothing comes back.
    const client = new pg.Client({ connectionString: ctx.urlFor(ctx.database, ctx.login) });
    await client.connect();
    try {
      for (const who of [other, abroad, ctx.admin]) {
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
    for (let n = 0; n < LINE_READS_PER_WINDOW; n++)
      await ctx.limiter.take(key, LINE_READS_PER_WINDOW);
    expect((await ctx.call("GET", "/me/lines", other)).status).toBe(429);
    expect((await ctx.call("GET", "/me/lines", reader)).status).toBe(200);

    // A data-only session opens export and deletion, not this: active or deactivated.
    const dataOnly = async () => {
      const token = signToken({ ...reader, role: "guest" }, KEY, "sa-east-1", "dev", 600, "data");
      const headers = { authorization: `Bearer ${token}` };
      return (await fetch(`${ctx.gateway.base}/v1/me/lines`, { headers })).status;
    };
    expect(await dataOnly()).toBe(401);
    await ctx.storage.forCompany(ctx.admin).updateMember(reader.user_id, { status: "deactivated" });
    expect(await dataOnly()).toBe(401);
    expect((await ctx.call("GET", "/me/lines", reader)).status).toBe(401);
  });

  it("have older rows cut to 30 days by the upgrade", async () => {
    const old = `${ctx.database}_up`;
    await query(adminUrl as string, `CREATE DATABASE ${old}`);
    try {
      await migrate(ctx.urlFor(old), { until: "0023_sso_flows.sql" });
      const company = newUuid();
      await query(
        ctx.urlFor(old),
        `INSERT INTO companies (id, name, plan, region) VALUES ('${company}', 'c', 'pilot', 'r')`,
      );
      for (const role of ["guest", "member"]) {
        const id = newUuid();
        await query(
          ctx.urlFor(old),
          `INSERT INTO users (company_id, id, email, display_name, native_language,
             learning_language, role)
           VALUES ('${company}', '${id}', '${role}@test.invalid', 'p', 'pt-BR', 'en', '${role}')`,
        );
        // Unexpired, as the rows in question are: one over the cap and one under it.
        for (const days of [60, 10]) {
          await query(
            ctx.urlFor(old),
            `INSERT INTO utterances (company_id, id, session_id, user_id, text, language,
               started_at, ended_at, expires_at, mode)
             VALUES ('${company}', '${newUuid()}', '${newUuid()}', '${id}', '${role}', 'en',
               now(), now(), now() + interval '${days} days', 'meeting')`,
          );
          await query(
            ctx.urlFor(old),
            `INSERT INTO interventions (company_id, id, session_id, segment_id, kind,
               target_user_id, expression, tier, latency_ms, shown, created_at, expires_at)
             VALUES ('${company}', '${newUuid()}', '${newUuid()}', '${newUuid()}', 'word_hint',
               '${id}', '${role}', 1, 1, false, now(), now() + interval '${days} days')`,
          );
        }
      }
      expect(await migrate(ctx.urlFor(old))).toContain("0024_guest_retention.sql");
      for (const [table, from, who] of [
        ["utterances", "ended_at", "text"],
        ["interventions", "created_at", "expression"],
      ]) {
        const found = await query(
          ctx.urlFor(old),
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

  /** A company that owns neither address. */
  const acmeLike = () =>
    createCompany(ctx.urlFor(ctx.database), {
      name: "third",
      plan: "team",
      region: "sa-east-1",
      domains: ["third.test"],
      admin: person("root@third.test"),
    });

  it("give way to the company that owns their address (D-066)", async () => {
    const other = await createCompany(ctx.urlFor(ctx.database), {
      name: "outside",
      plan: "team",
      region: "sa-east-1",
      domains: ["outside.test"],
      admin: person("root@outside.test"),
    });
    const invited = async (email: string) => {
      const made = await ctx.storage.forCompany(ctx.member).addGuest(person(email));
      const scope = { company_id: ctx.admin.company_id, user_id: made.user_id };
      await ctx.storage.forVoice(scope).consent("v");
      await ctx.storage.forVoice(scope).enrol({
        embedding: Buffer.alloc(8),
        model: "tone",
        version: "v",
      });
      await ctx.storage.forUser(scope).saveSentence(newUuid(), {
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
          await query(
            ctx.urlFor(ctx.database),
            `SELECT 1 FROM ${table} WHERE ${column} = '${user_id}'`,
          )
        ).rows.length;
      return total;
    };
    const first = await invited("pat@outside.test");
    const second = await invited("sam@outside.test");
    expect(await left(first.user_id)).toBe(4);
    // A company that does not own the domain cannot take a guest's place.
    const body = { ...person("pat@outside.test"), role: "member" };
    expect((await ctx.call("POST", "/company/members", ctx.admin, body)).status).toBe(422);
    await expect(
      addMember(ctx.urlFor(ctx.database), (await acmeLike()).company_id, {
        ...person("pat@outside.test"),
        role: "member",
      }),
    ).rejects.toThrow();
    expect(await left(first.user_id)).toBe(4);

    // The owner's admin: the same reply as for any new member, and the guest is gone.
    const added = await ctx.call("POST", "/company/members", other, body);
    expect(added.status).toBe(201);
    expect(validateMember(added.body)).toBe(true);
    expect(await left(first.user_id)).toBe(0);

    // The operator script of the owning company too.
    const logged: unknown[] = [];
    await addMember(
      ctx.urlFor(ctx.database),
      other.company_id,
      { ...person("sam@outside.test"), role: "member" },
      (event, fields) => logged.push({ event, ...fields }),
    );
    expect(await left(second.user_id)).toBe(0);
    // Ids and a count, nothing of the person.
    expect(logged).toEqual([{ event: "guests_released", company_id: other.company_id, count: 1 }]);

    // A member elsewhere is not a guest: still taken.
    const third = { ...person("ana@acme.test"), role: "member" as const };
    await expect(addMember(ctx.urlFor(ctx.database), other.company_id, third)).rejects.toThrow();
    // The application cannot name a company to release in.
    const direct = new pg.Client({ connectionString: ctx.urlFor(ctx.database, ctx.login) });
    await direct.connect();
    await expect(
      direct.query("SELECT ignis_release_guest($1, $2)", [other.company_id, "x@outside.test"]),
    ).rejects.toThrow("permission denied");
    await direct.end();
  });
});
