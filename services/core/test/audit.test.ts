// The audit log (F16, D-075) against a real Postgres: what is recorded, by whom, who reads it,
// that nobody rewrites it, its retention and its CSV. Setup as company.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { type AuditEvent, type AuditPage, type Room, validateAuditPage } from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { csvCell } from "../src/gateway/audit.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { addMember, createCompany, registerRoomUnit } from "../src/storage/operator.ts";
import { KEY, startGateway } from "./helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_au_${suffix}`;
const login = `ignis_test_au_app_${suffix}`;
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

async function query(url: string, sql: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql, values);
  } finally {
    await client.end();
  }
}

describe("the CSV of the audit log", () => {
  it("lets no cell run as a formula or break its row", () => {
    for (const bad of ["=1+1", "+1", "-1", "@SUM(A1)", "  =x", "\t=x", "\r=x", "＝x"])
      expect(csvCell(bad).startsWith(`"'`), JSON.stringify(bad)).toBe(true);
    expect(csvCell('Ana "A"\r\n=cmd')).toBe('"Ana ""A""  =cmd"');
    expect(csvCell("Ana")).toBe('"Ana"');
  });
});

describe.skipIf(!enabled)("the audit log", () => {
  let storage: Storage;
  let gateway: Awaited<ReturnType<typeof startGateway>>;
  let acme: Scope; // Enterprise
  let globex: Scope; // Team
  let ana: Scope; // a member of acme

  async function call<T = Record<string, unknown>>(
    method: string,
    path: string,
    who: Scope,
    body?: unknown,
  ) {
    const raw = typeof body === "string";
    const response = await fetch(`${gateway.base}/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${signToken({ ...who, role: "member" }, KEY, "sa-east-1", "dev")}`,
        ...(body === undefined ? {} : { "content-type": raw ? "text/csv" : "application/json" }),
      },
      ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
    });
    const text = await response.text();
    const json = response.headers.get("content-type")?.startsWith("application/json");
    return { status: response.status, body: (json ? JSON.parse(text) : text) as T };
  }

  const entries = async (who: Scope, query = "") => {
    const reply = await call<AuditPage>("GET", `/company/audit${query}`, who);
    expect(reply.status).toBe(200);
    expect(validateAuditPage(reply.body)).toBe(true);
    return reply.body;
  };

  const company = (name: string, plan: "team" | "enterprise") =>
    createCompany(urlFor(database), {
      name,
      plan,
      region: "sa-east-1",
      domains: [`${name}.test`],
      admin: {
        email: `boss@${name}.test`,
        display_name: `Boss of ${name}`,
        native_language: "pt-BR",
        learning_language: "en",
      },
    });

  const person = (name: string, domain = "acme.test") => ({
    email: `${name}@${domain}`,
    display_name: name,
    role: "member" as const,
    native_language: "pt-BR" as const,
    learning_language: "en" as const,
  });

  const term = (surface: string) => ({
    surface,
    language: "en",
    kind: "product",
    meaning: "o produto",
    meaning_language: "pt-BR",
  });

  beforeAll(async () => {
    expect(Boolean(adminUrl), "DATABASE_URL must be set in CI").toBe(true);
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
    acme = await company("acme", "enterprise");
    globex = await company("globex", "team");
    gateway = await startGateway("dev", undefined, {
      people: storagePeople(storage, "sa-east-1"),
      slow: {
        storage,
        queue: { publish: async () => {}, subscribe: async () => {}, close: async () => {} },
      },
      limiter: memoryRateLimiter(),
    });
    const added = await call<{ user_id: string }>("POST", "/company/members", acme, person("ana"));
    ana = { company_id: acme.company_id, user_id: added.body.user_id };
  }, 60_000);

  afterAll(async () => {
    await gateway?.close();
    await storage?.close();
    if (!adminUrl) return;
    await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
  });

  it("records one entry for each admin action, with no personal text", async () => {
    const seen = new Set((await entries(acme)).items.map((e) => e.audit_event_id));
    /** The entries added by `work`. */
    const during = async (work: () => Promise<unknown>) => {
      await work();
      const added = (await entries(acme)).items.filter((e) => !seen.has(e.audit_event_id));
      for (const e of added) seen.add(e.audit_event_id);
      return added;
    };
    const one = async (action: string, work: () => Promise<unknown>) => {
      const added = await during(work);
      expect(
        added.map((e) => e.action),
        action,
      ).toEqual([action as AuditEvent["action"]]);
      return added[0] as AuditEvent;
    };

    const added = await one("member.added", () =>
      call("POST", "/company/members", acme, person("bia")),
    );
    expect(added.actor).toEqual({
      kind: "user",
      user_id: acme.user_id,
      display_name: "Boss of acme",
    });
    const bia = added.target.id;
    await one("member.updated", () =>
      call("PATCH", `/company/members/${bia}`, acme, { role: "admin" }),
    );
    await one("member.deactivated", () =>
      call("PATCH", `/company/members/${bia}`, acme, { status: "deactivated" }),
    );
    // Any member may add a guest; the entry says who.
    const guest = await one("guest.added", () =>
      call("POST", "/company/guests", ana, {
        email: "guest@elsewhere.test",
        display_name: "A Guest",
        native_language: "en",
        learning_language: "pt-BR",
      }),
    );
    expect(guest.actor.user_id).toBe(ana.user_id);

    let id = "";
    await one("term.added", async () => {
      const made = await call<{ term_id: string }>("POST", "/company/terms", acme, term("Atlas"));
      id = made.body.term_id;
    });
    await one("term.approved", () => call("POST", `/company/terms/${id}/approve`, acme));
    await one("term.rejected", () => call("POST", `/company/terms/${id}/reject`, acme));
    const imported = await one("term.imported", () =>
      call(
        "POST",
        "/company/terms/import",
        acme,
        "Falcon,en,product,o produto,pt-BR\nAtlas,en,product,o produto,pt-BR\n",
      ),
    );
    expect(imported.details).toEqual({ source: "csv", imported: "1", skipped: "1" });

    const settings = (await call("GET", "/company/settings", acme)).body;
    const saved = await one("settings.updated", () =>
      call("PUT", "/company/settings", acme, { ...settings, retention_days: 60 }),
    );
    expect(saved.details).toEqual({ retention_days: "60" });

    let room = "";
    await one("room.created", async () => {
      room = (await call<Room>("POST", "/rooms", acme, { name: "Sala da Ana" })).body.room_id;
    });
    const updated = await one("room.updated", () =>
      call("PATCH", `/rooms/${room}`, acme, { name: "Sala do Ben", profile: "boardroom" }),
    );
    expect(updated.details).toEqual({ profile: "boardroom", name: "changed" });
    const unit = await registerRoomUnit(urlFor(database), `IGN-${newUuid()}`);
    let device = "";
    await one("device.paired", async () => {
      const body = { room_id: room, pairing_code: unit.pairing_code };
      device = (await call<{ device_id: string }>("POST", "/devices/room/pair", acme, body)).body
        .device_id;
    });
    await one("device.revoked", () => call("DELETE", `/devices/${device}`, acme));

    // The operator's.
    const operator = await one("member.added", () =>
      addMember(urlFor(database), acme.company_id, person("con", "contractor.test")),
    );
    expect(operator.actor).toEqual({ kind: "operator", user_id: null, display_name: null });
    const again = await registerRoomUnit(urlFor(database), `IGN-${newUuid()}`);
    await one("device.paired", () =>
      call("POST", "/devices/room/pair", acme, {
        room_id: room,
        pairing_code: again.pairing_code,
      }),
    );
    const revoked = await one("device.revoked", () =>
      registerRoomUnit(urlFor(database), again.serial, "code"),
    );
    expect(revoked.actor.kind).toBe("operator");

    // A company connection, once it is made; a person's own calendar never.
    const repo = storage.forCompany(acme);
    const slack = await repo.startIntegration("company", "slack");
    const own = await repo.startIntegration("me", "google");
    const connect = () =>
      storage.signIn.integrationEvent(slack, acme.company_id, acme.user_id, "c1", "connected");
    await one("integration.connected", connect);
    expect(await during(connect)).toEqual([]);
    expect(
      await during(async () => {
        await storage.signIn.integrationEvent(
          own,
          acme.company_id,
          acme.user_id,
          "c2",
          "connected",
        );
        await repo.removeIntegration("me", "google");
      }),
    ).toEqual([]);
    await one("integration.disconnected", () => repo.removeIntegration("company", "slack"));
    const proposed = await one("term.imported", async () => {
      await repo.addTerm({
        surface: "Kite",
        language: "en",
        kind: "product",
        meaning: "o produto",
        meaning_language: "pt-BR",
        source: "slack",
      });
      await repo.recordTermImport({ source: "slack", imported: 1, skipped: 0 });
    });
    expect(proposed.actor.kind).toBe("system");

    // Reads, a person's own changes, refused and empty actions: nothing.
    expect(
      await during(async () => {
        await call("GET", "/company/members", acme);
        await call("GET", "/company/audit", acme);
        await call("PATCH", "/me", ana, { display_name: "=HYPERLINK(1)" });
        await call("PATCH", `/company/members/${newUuid()}`, acme, { role: "admin" });
        await call("POST", "/company/members", acme, person("ana"));
        await call("POST", "/company/members", ana, person("eve"));
        // The last admin stays one: the entry goes back with the change.
        const last = await call("PATCH", `/company/members/${acme.user_id}`, acme, {
          role: "member",
        });
        expect(last.status).toBe(409);
      }),
    ).toEqual([]);

    const all = JSON.stringify((await entries(acme)).items.map((e) => [e.target, e.details]));
    expect(all).not.toMatch(/@|Sala|Atlas|Falcon|Guest|o produto/);
  });

  it("pages newest first and filters by action and time, for admins only", async () => {
    const first = await entries(acme);
    const times = first.items.map((e) => e.at);
    expect([...times].sort().reverse()).toEqual(times);

    const paged = await storage.forAudit(acme).page({ limit: 2 });
    const second = await entries(acme, `?cursor=${paged.next_cursor}`);
    expect(second.items[0]?.audit_event_id).toBe(first.items[2]?.audit_event_id as string);

    const added = await entries(acme, "?action=member.added");
    expect(added.items.every((e) => e.action === "member.added")).toBe(true);
    expect(
      (await entries(acme, "?from=2000-01-01T00:00:00Z&to=2000-02-01T00:00:00Z")).items,
    ).toEqual([]);
    for (const bad of ["?action=report.read", "?from=yesterday", "?cursor=1"])
      expect((await call("GET", `/company/audit${bad}`, acme)).status).toBe(400);

    expect((await call("GET", "/company/audit", ana)).status).toBe(403);
    expect((await call("GET", "/company/audit/export", ana)).status).toBe(403);
    const theirs = await entries(globex);
    expect(theirs.items.map((e) => [e.action, e.actor.kind])).toEqual([
      ["member.added", "operator"],
    ]);
  });

  it("exports CSV for Enterprise only, safe against formula injection", async () => {
    const team = await call("GET", "/company/audit/export", globex);
    expect(team).toMatchObject({ status: 403, body: { code: "enterprise_only" } });

    // A member names themselves a formula, then does something that is recorded.
    await call("PATCH", "/me", ana, { display_name: "=HYPERLINK(1)" });
    await call("POST", "/company/guests", ana, {
      email: "other@elsewhere.test",
      display_name: "Other",
      native_language: "en",
      learning_language: "pt-BR",
    });
    const reply = await call<string>("GET", "/company/audit/export", acme);
    expect(reply.status).toBe(200);
    expect(reply.body.startsWith('"audit_event_id","at",')).toBe(true);
    expect(reply.body).toContain(`"'=HYPERLINK(1)"`);
    expect(reply.body).not.toContain(`,"=`);
    const total = (await storage.forAudit(acme).page({ limit: 500 })).items.length;
    expect(reply.body.trimEnd().split("\r\n")).toHaveLength(total + 1);
  });

  it("is append-only for the application, forged by nobody, and purged after 24 months", async () => {
    const app = new pg.Client({ connectionString: urlFor(database, login) });
    await app.connect();
    const as = async (who: Scope, sql: string) => {
      await app.query("SELECT set_config('app.company_id', $1, false)", [who.company_id]);
      await app.query("SELECT set_config('app.user_id', $1, false)", [who.user_id]);
      return app.query(sql);
    };
    try {
      for (const sql of [
        "UPDATE audit_events SET action = 'sso.updated'",
        "DELETE FROM audit_events",
        "TRUNCATE audit_events",
        `INSERT INTO audit_events (company_id, id, actor_kind, action, target_type, target_id)
         VALUES (current_setting('app.company_id')::uuid, gen_random_uuid(), 'user',
           'sso.updated', 'company', 'x')`,
        `SELECT ignis_audit_write(current_setting('app.company_id')::uuid, 'operator', NULL,
           'sso.updated', 'company', 'x', '{}')`,
      ])
        await expect(as(acme, sql)).rejects.toMatchObject({ code: "42501" });
      const forge = "SELECT ignis_audit('settings.updated', 'company', 'x', '{}')";
      await expect(as(ana, forge)).rejects.toMatchObject({ code: "42501" });
      // Free text does not fit in the details.
      await expect(
        as(acme, `SELECT ignis_audit('sso.updated', 'company', 'x', '{"a": "Ana Silva"}')`),
      ).rejects.toMatchObject({ code: "23514" });
      expect((await as(ana, "SELECT * FROM audit_events")).rows).toEqual([]);
    } finally {
      await app.end();
    }

    const old = newUuid();
    const kept = newUuid();
    await query(
      urlFor(database),
      `INSERT INTO audit_events (company_id, id, at, actor_kind, action, target_type, target_id)
       VALUES ($1, $2, now() - interval '25 months', 'system', 'sso.updated', 'company', 'x'),
              ($1, $3, now() - interval '23 months', 'system', 'sso.updated', 'company', 'x')`,
      [acme.company_id, old, kept],
    );
    await storage.purgeExpired();
    const left = await query(urlFor(database), "SELECT id FROM audit_events WHERE id IN ($1, $2)", [
      old,
      kept,
    ]);
    expect(left.rows).toEqual([{ id: kept }]);
  });
});
