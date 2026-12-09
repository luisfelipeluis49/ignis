// SCIM directory sync, enforcement, audit, plan downgrade, RLS and logging (D-029, D-065,
// D-066, D-077) against a real Postgres, with the fake identity service.
// Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { type AuditPage, type Member, type MembersPage, validateAuditPage } from "@ignis/contracts";
import pg from "pg";
import { newUuid, type Scope } from "../src/storage/index.ts";
import { Client } from "./helpers.ts";
import {
  createSsoHarness,
  type SsoHarness,
  ssoEnabled,
  tokenFor,
  URL_OF_WEB_APP,
  WEBHOOK_KEY,
} from "./sso-helpers.ts";

describe.skipIf(!ssoEnabled)("SCIM directory and enforcement", () => {
  let h: SsoHarness;

  beforeAll(async () => {
    h = await createSsoHarness("scim");
    await h.add(h.acme, "plain@acme.test");
    await h.setupSso(h.acme, h.boss);
    await h.setupSso(h.globex, h.globexBoss);
    await h.gateway.call("PUT", "/v1/company/sso", h.boss, { required: true });
    await h.gateway.call("PUT", "/v1/company/sso", h.boss, { required: false });
  }, 30_000);

  afterAll(async () => {
    await h?.close();
  });

  it("takes only webhooks that are signed, fresh and new", async () => {
    const { acme, gateway, orgOf, secrets, post, person, directory } = h;
    const data = { id: "du_sig", organization_id: orgOf(acme), state: "active" };
    const body = { ...data, email: "sig@acme.test" };
    expect((await post("dsync.user.created", body, { key: "another" })).status).toBe(401);
    const old = { signedAt: Date.now() - 10 * 60_000 };
    expect((await post("dsync.user.created", body, old)).status).toBe(401);
    const bare = await gateway.call("POST", "/v1/integrations/workos/webhook", null, "{}");
    expect(bare.status).toBe(401);
    expect(await person("sig@acme.test")).toBeUndefined();

    secrets.push("sig@acme.test");
    expect((await post("dsync.user.created", body, { id: "event_once" })).status).toBe(204);
    expect((await person("sig@acme.test"))?.status).toBe("active");
    // The same event again changes nothing, whatever it now says.
    await post("dsync.user.deleted", body, { id: "event_once" });
    expect((await person("sig@acme.test"))?.status).toBe("active");
    // An organization of nobody's.
    await directory(
      { company_id: newUuid(), user_id: newUuid() },
      "created",
      "du_x",
      "x@acme.test",
    );
    expect(await person("x@acme.test")).toBeUndefined();
  });

  it("creates members from the directory, on the company's own domains only", async () => {
    const { acme, globex, globexBoss, gateway, directory, person, add } = h;
    await directory(acme, "created", "du_new", "new@acme.test", { role: { slug: "admin" } });
    expect(await person("new@acme.test")).toMatchObject({
      company_id: acme.company_id,
      role: "member",
      status: "active",
      display_name: "Dir Person",
    });
    // A second time: nothing new.
    await directory(acme, "updated", "du_new", "new@acme.test");
    for (const email of ["x@globex.test", "x@gmail.com", "x@elsewhere.test"]) {
      await directory(acme, "created", `du_${email}`, email);
      expect(await person(email)).toBeUndefined();
    }
    // Somebody else's account with an address of this domain is not taken over.
    await add(globex, "lent@acme.test");
    await directory(acme, "created", "du_lent", "lent@acme.test");
    expect((await person("lent@acme.test"))?.company_id).toBe(globex.company_id);
    // Nor deactivated.
    await directory(acme, "deleted", "du_lent2", "lent@acme.test");
    expect((await person("lent@acme.test"))?.status).toBe("active");
    // A guest elsewhere gives way (D-066).
    await gateway.call("POST", "/v1/company/guests", globexBoss, {
      email: "visitor@acme.test",
      display_name: "Visitor",
      native_language: "en",
      learning_language: "pt-BR",
    });
    expect((await person("visitor@acme.test"))?.company_id).toBe(globex.company_id);
    await directory(acme, "created", "du_visitor", "visitor@acme.test");
    expect(await person("visitor@acme.test")).toMatchObject({
      company_id: acme.company_id,
      role: "member",
    });
  });

  it("ends access at once when the directory deactivates a person", async () => {
    const {
      acme,
      gateway,
      storage,
      practice,
      directory,
      person,
      query,
      urlFor,
      database,
      granted,
      exchange,
    } = h;
    await directory(acme, "created", "du_gone", "gone@acme.test");
    const gone = (await person("gone@acme.test")) as { id: string };
    const scope = { company_id: acme.company_id, user_id: gone.id };
    const token = tokenFor(scope);
    const session = await gateway.createSession(token);
    const client = await Client.open(session.stream_url, token);
    await practice.create("ses_practice_gone", { ...scope, role: "member" } as Scope);
    expect(practice.all.size).toBe(1);
    await storage.forVoice(scope).consent("test-text");
    // A sentence recognised by voice, to be forgotten with the consent (D-065).
    await query(
      urlFor(database),
      `INSERT INTO recognised_lines (company_id, user_id, segment_id, session_id, ended_at)
       VALUES ($1, $2, gen_random_uuid(), gen_random_uuid(), now())`,
      [acme.company_id, gone.id],
    );

    await directory(acme, "updated", "du_gone", "gone@acme.test", { state: "inactive" });
    await client.closed;
    expect(practice.all.size).toBe(0);
    expect((await gateway.call("GET", "/v1/me", token)).status).toBe(401);
    expect((await person("gone@acme.test"))?.status).toBe("deactivated");
    const kept = await query(
      urlFor(database),
      `SELECT (SELECT count(*) FROM consents WHERE user_id = $1 AND withdrawn_at IS NULL)::int
                AS consents,
              (SELECT count(*) FROM recognised_lines
                WHERE user_id = $1 AND forgotten_at IS NULL)::int AS lines`,
      [gone.id],
    );
    expect(kept.rows[0]).toEqual({ consents: 0, lines: 0 });
    expect((await exchange(granted(acme, "gone@acme.test"))).status).toBe(401);

    // Never reactivated by the directory, even as a new directory user.
    await directory(acme, "updated", "du_gone", "gone@acme.test");
    await directory(acme, "deleted", "du_gone", "gone@acme.test");
    await directory(acme, "created", "du_gone_again", "gone@acme.test");
    expect((await person("gone@acme.test"))?.status).toBe("deactivated");
  });

  it("is not undone by events that arrive late", async () => {
    const { acme, gateway, boss, directory, person, getClock } = h;
    const stale = { updated_at: new Date(getClock()).toISOString() };
    await directory(acme, "created", "du_late", "late@acme.test");
    await directory(acme, "updated", "du_late", "late@acme.test", { state: "suspended" });
    // An admin brings them back; the older "inactive" and "active" events say nothing new.
    const { id } = (await person("late@acme.test")) as { id: string };
    await gateway.call("PATCH", `/v1/company/members/${id}`, boss, { status: "active" });
    await directory(acme, "updated", "du_late", "late@acme.test", { ...stale, state: "inactive" });
    expect((await person("late@acme.test"))?.status).toBe("active");

    // Deleted before the creation arrives: the person is not made.
    await directory(acme, "deleted", "du_never", "never@acme.test");
    await directory(acme, "created", "du_never", "never@acme.test", stale);
    expect(await person("never@acme.test")).toBeUndefined();

    // A directory user that was replaced no longer speaks for the person.
    await directory(acme, "created", "du_old", "moved@acme.test");
    await directory(acme, "created", "du_next", "moved@acme.test");
    await directory(acme, "deleted", "du_old", "moved@acme.test");
    expect((await person("moved@acme.test"))?.status).toBe("active");
    await directory(acme, "deleted", "du_next", "moved@acme.test");
    expect((await person("moved@acme.test"))?.status).toBe("deactivated");
  });

  it("deactivates a person it never created, of its own company only", async () => {
    const { acme, globex, gateway, add, directory, person } = h;
    const earlier = await add(acme, "earlier@acme.test");
    await directory(globex, "deleted", "du_theirs", "earlier@acme.test");
    expect((await person("earlier@acme.test"))?.status).toBe("active");
    await directory(acme, "deleted", "du_earlier", "earlier@acme.test");
    expect((await gateway.call("GET", "/v1/me", earlier.token)).status).toBe(401);
  });

  it("never removes the last admin, and keeps roles in Ignis", async () => {
    const { acme, gateway, boss, add, directory, person } = h;
    const second = await add(acme, "second@acme.test", "admin");
    await directory(acme, "updated", "du_second", "second@acme.test", {
      role: { slug: "member" },
    });
    expect((await person("second@acme.test"))?.role).toBe("admin");
    await directory(acme, "deleted", "du_second", "second@acme.test");
    expect((await person("second@acme.test"))?.status).toBe("deactivated");
    expect((await gateway.call("GET", "/v1/me", second.token)).status).toBe(401);

    await directory(acme, "deleted", "du_boss", "boss@acme.test");
    expect(await person("boss@acme.test")).toMatchObject({ role: "admin", status: "active" });
    expect((await gateway.call("GET", "/v1/me", boss)).status).toBe(200);
  });

  it("audits what the directory and the admin did, with ids only", async () => {
    const { gateway, boss, globexBoss } = h;
    const page = await gateway.call<AuditPage>("GET", "/v1/company/audit", boss);
    expect(validateAuditPage(page.body)).toBe(true);
    const items = page.body.items;
    const of = (action: string, kind: string) =>
      items.filter((e) => e.action === action && e.actor.kind === kind);
    expect(of("member.added", "scim").length).toBeGreaterThan(0);
    expect(of("member.deactivated", "scim").length).toBeGreaterThan(0);
    expect(of("sso.updated", "user").map((e) => e.details)).toEqual(
      expect.arrayContaining([{ required: "true" }, { required: "false" }, { portal: "sso" }]),
    );
    expect(of("sso.updated", "system").map((e) => e.details)).toContainEqual({
      status: "active",
    });
    for (const event of of("member.added", "scim")) expect(event.actor.user_id).toBeNull();
    expect(JSON.stringify(items.map((e) => e.details))).not.toContain("@");
    const members = await gateway.call<MembersPage>("GET", "/v1/company/members", globexBoss);
    expect(members.body.items.map((m: Member) => m.email).join()).not.toContain("new@acme.test");
  });

  it("stops when the company is no longer Enterprise, but still deactivates", async () => {
    const {
      acme,
      gateway,
      boss,
      query,
      urlFor,
      database,
      begin,
      magicLink,
      ssoStart,
      granted,
      redeem,
      directory,
      person,
    } = h;
    await gateway.call("PUT", "/v1/company/sso", boss, { required: true });
    await directory(acme, "created", "du_down", "down@acme.test");
    const begun = await begin("plain@acme.test");
    const setPlan = (plan: string) =>
      query(urlFor(database), "UPDATE companies SET plan = $2 WHERE id = $1", [
        acme.company_id,
        plan,
      ]);
    await setPlan("team");
    try {
      expect((await magicLink("third@acme.test")).status).toBe(202);
      expect((await ssoStart("plain@acme.test")).status).toBe(404);
      const late = { code: granted(acme, "plain@acme.test"), ...begun };
      expect((await redeem(late)).status).toBe(401);
      await directory(acme, "created", "du_after", "after@acme.test");
      expect(await person("after@acme.test")).toBeUndefined();
      await directory(acme, "deleted", "du_down", "down@acme.test");
      expect((await person("down@acme.test"))?.status).toBe("deactivated");
    } finally {
      await setPlan("enterprise");
      await gateway.call("PUT", "/v1/company/sso", boss, { required: false });
    }
  });

  it("keeps the application's role to what row-level security allows", async () => {
    const { acme, globex, orgOf, person, urlFor, database, login } = h;
    async function asApp(scope: Scope, sql: string) {
      const client = new pg.Client({ connectionString: urlFor(database, login) });
      await client.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.company_id', $1, true)", [scope.company_id]);
        await client.query("SELECT set_config('app.user_id', $1, true)", [scope.user_id]);
        return await client.query(sql);
      } finally {
        await client.end();
      }
    }
    const plain = (await person("plain@acme.test")) as { id: string };
    const member = { company_id: acme.company_id, user_id: plain.id };
    expect((await asApp(member, "SELECT * FROM company_sso")).rowCount).toBe(0);
    expect((await asApp(member, "SELECT * FROM sso_connections")).rowCount).toBe(0);
    expect((await asApp(member, "UPDATE company_sso SET required = true")).rowCount).toBe(0);
    await expect(asApp(member, "SELECT ignis_set_sso_organization('org_x')")).rejects.toThrow();
    const own = await asApp(acme, "SELECT company_id FROM company_sso");
    expect(own.rows).toEqual([{ company_id: acme.company_id }]);
    for (const sql of [
      "SELECT * FROM scim_users",
      "SELECT * FROM sso_events",
      `UPDATE company_sso SET organization_id = '${orgOf(globex)}'`,
      "INSERT INTO sso_connections VALUES (gen_random_uuid(), 'c', true, false, now())",
      // Another company's organization.
      `SELECT ignis_set_sso_organization('${orgOf(globex)}')`,
    ])
      await expect(asApp(acme, sql)).rejects.toThrow();
  });

  it("logs no address, code, state, link or token", () => {
    const { gateway, secrets } = h;
    const all = gateway.logs.join("");
    expect(all).toContain("scim_user");
    for (const secret of [...secrets, WEBHOOK_KEY, URL_OF_WEB_APP, "@acme.test", "sso.invalid"])
      expect(all).not.toContain(secret);
  });
});
