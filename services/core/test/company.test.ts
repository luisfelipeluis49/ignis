// The company's tables against a real Postgres: isolation, admin rules, sign-in and the upgrade
// from M4. Same setup as storage.test.ts. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import pg from "pg";
import { devId } from "../src/dev/ids.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { addMember, createCompany, seedDev } from "../src/storage/operator.ts";

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_co_${suffix}`;
const login = `ignis_test_co_app_${suffix}`;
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

const company = (name: string, plan: "team" | "enterprise" = "enterprise") =>
  createCompany(urlFor(database), {
    name,
    plan,
    region: "sa-east-1",
    domains: [`${name}.test`],
    admin: {
      email: `Boss@${name}.test`,
      display_name: "Boss",
      native_language: "pt-BR",
      learning_language: "en",
    },
  });

const person = (name: string, role: "admin" | "member" = "member") => ({
  email: `${name}@acme.test`,
  display_name: name,
  role,
  native_language: "pt-BR" as const,
  learning_language: "en" as const,
});

const term = {
  surface: "Atlas",
  language: "en" as const,
  kind: "product" as const,
  meaning: "o painel",
  meaning_language: "pt-BR" as const,
  source: "admin" as const,
};

describe.skipIf(!enabled)("company data against Postgres", () => {
  let storage: Storage;
  let boss: Scope;
  let ana: Scope;
  let other: Scope;
  const repo = (scope: Scope) => storage.forCompany(scope);

  /** One statement as the application's login in the scope. */
  async function asApp(scope: Scope, sql: string, values: unknown[] = []) {
    const client = new pg.Client({ connectionString: urlFor(database, login) });
    await client.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.company_id', $1, true), set_config('app.user_id', $2, true)",
        [scope.company_id, scope.user_id],
      );
      const result = await client.query(sql, values);
      await client.query("COMMIT");
      return result;
    } finally {
      await client.end();
    }
  }

  beforeAll(async () => {
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
    boss = await company("acme");
    other = await company("globex", "team");
    const added = await repo(boss).addMember(person("Ana"));
    ana = { company_id: boss.company_id, user_id: added.user_id };
  });

  afterAll(async () => {
    await storage?.close();
    if (!adminUrl) return;
    await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
  });

  it("counts the seats in use, for admins only (D-136)", async () => {
    // The admin and Ana at least; guests and deactivated people are not seats.
    expect(await repo(boss).seatsUsed()).toBeGreaterThanOrEqual(2);
    await expect(repo(ana).seatsUsed()).rejects.toThrow("admins only");
  });

  it("lists members for admins, a page at a time", async () => {
    const first = await repo(boss).members({ limit: 1 });
    expect(first.items).toMatchObject([{ email: "boss@acme.test", role: "admin" }]);
    const second = await repo(boss).members({ limit: 1, cursor: first.next_cursor });
    expect(second).toMatchObject({ items: [{ email: "ana@acme.test" }], next_cursor: null });
  });

  it("tells a member their colleagues' names and languages, never across companies", async () => {
    expect(await repo(ana).colleagues([boss.user_id, other.user_id])).toEqual([
      {
        user_id: boss.user_id,
        display_name: "Boss",
        native_language: "pt-BR",
        learning_language: "en",
      },
    ]);
  });

  it("keeps an email to one company", async () => {
    await expect(repo(boss).addMember(person("ANA"))).rejects.toMatchObject({
      code: "email_taken",
    });
    await expect(addMember(urlFor(database), other.company_id, person("ANA"))).rejects.toThrow();
  });

  it("holds the application to the company's domains, and not the operator (D-047)", async () => {
    const outside = { ...person("con"), email: "Con@Contractor.test" };
    await expect(repo(boss).addMember(outside)).rejects.toMatchObject({
      code: "domain_not_allowed",
    });

    // In the database, whatever the backend does.
    const app = new pg.Client({ connectionString: urlFor(database, login) });
    await app.connect();
    try {
      await app.query("SELECT set_config('app.company_id', $1, false)", [boss.company_id]);
      await app.query("SELECT set_config('app.user_id', $1, false)", [boss.user_id]);
      await expect(
        app.query(
          `INSERT INTO users (company_id, id, email, display_name, native_language,
             learning_language, role)
           VALUES ($1, $2, 'con@contractor.test', 'con', 'en', 'pt-BR', 'member')`,
          [boss.company_id, newUuid()],
        ),
      ).rejects.toMatchObject({ constraint: "domain_not_allowed" });
      await expect(
        app.query("UPDATE companies SET email_domains = '{contractor.test}'"),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await app.end();
    }

    const added = await addMember(urlFor(database), boss.company_id, outside);
    expect(await repo(boss).updateMember(added.user_id, { status: "deactivated" })).toMatchObject({
      email: "con@contractor.test",
      status: "deactivated",
    });
  });

  it("keeps a domain to one company, and takes no public mail domain (D-047)", async () => {
    const make = (name: string, domains: string[]) =>
      createCompany(urlFor(database), {
        name,
        plan: "team",
        region: "sa-east-1",
        domains,
        admin: { ...person("root"), email: `root-${name}@${domains[0]}` },
      });
    await expect(make("copy", ["copy.test", "Acme.test"])).rejects.toMatchObject({
      code: "domain_taken",
    });
    await expect(make("mail", ["mail.test", "Gmail.com"])).rejects.toMatchObject({
      code: "public_domain",
    });
    // In the database too, whoever writes it.
    await expect(
      query(
        urlFor(database),
        `UPDATE companies SET email_domains = '{acme.test}' WHERE id = '${other.company_id}'`,
      ),
    ).rejects.toMatchObject({ constraint: "company_domains_pkey" });
  });

  it("removes public and shared domains that were stored before, from every holder", async () => {
    const old = `${database}_shared`;
    await query(adminUrl as string, `CREATE DATABASE ${old}`);
    try {
      await migrate(urlFor(old), { until: "0013_forgetting.sql" });
      await query(
        urlFor(old),
        `INSERT INTO companies (id, name, plan, region, email_domains) VALUES
           ('${newUuid()}', 'a', 'team', 'sa-east-1', '{a.test,both.test,gmail.com}'),
           ('${newUuid()}', 'b', 'team', 'sa-east-1', '{b.test,both.test}')`,
      );
      await migrate(urlFor(old));
      const kept = await query(urlFor(old), "SELECT email_domains FROM companies ORDER BY name");
      expect(kept.rows).toEqual([{ email_domains: ["a.test"] }, { email_domains: ["b.test"] }]);
      const rows = await query(urlFor(old), "SELECT domain FROM company_domains ORDER BY domain");
      expect(rows.rows).toEqual([{ domain: "a.test" }, { domain: "b.test" }]);
    } finally {
      await query(adminUrl as string, `DROP DATABASE IF EXISTS ${old} WITH (FORCE)`);
    }
    // A database of its own, migrated twice: well past the default 5 s on a loaded machine.
  }, 60_000);

  it("makes no company whose first admin is outside its domains", async () => {
    const make = (domains: string[]) =>
      createCompany(urlFor(database), {
        name: "stray",
        plan: "team",
        region: "sa-east-1",
        domains,
        admin: {
          email: "boss@stray.test",
          display_name: "Boss",
          native_language: "pt-BR",
          learning_language: "en",
        },
      });
    await expect(make(["other.test"])).rejects.toMatchObject({ code: "domain_not_allowed" });
    await expect(make([])).rejects.toMatchObject({ code: "invalid_domain" });
    await expect(make(["@stray.test"])).rejects.toMatchObject({ code: "invalid_domain" });
  });

  it("lets a member change their profile and nothing an admin decides", async () => {
    expect(await repo(ana).updateAccount({ display_name: "Aninha" })).toMatchObject({
      display_name: "Aninha",
      role: "member",
      status: "active",
    });
    const forbidden = { code: "forbidden" };
    await expect(repo(ana).members()).rejects.toMatchObject(forbidden);
    await expect(repo(ana).addMember(person("eve", "admin"))).rejects.toMatchObject(forbidden);
    await expect(repo(ana).updateMember(ana.user_id, { role: "admin" })).rejects.toMatchObject(
      forbidden,
    );
    await expect(repo(ana).saveSettings(await repo(ana).settings())).rejects.toMatchObject(
      forbidden,
    );
    await expect(repo(ana).addTerm(term)).rejects.toMatchObject(forbidden);
    await expect(repo(ana).setTermStatus(newUuid(), "approved")).rejects.toMatchObject(forbidden);
    await expect(repo(ana).companyIntegrations()).rejects.toMatchObject(forbidden);
    await expect(repo(ana).startIntegration("company", "slack")).rejects.toMatchObject(forbidden);
    await expect(repo(ana).removeIntegration("company", "slack")).rejects.toMatchObject(forbidden);
  });

  it("enforces the admin rules in the database too", async () => {
    const denied = { code: "42501" };
    for (const sql of [
      "UPDATE users SET role = 'admin' WHERE id = current_setting('app.user_id')::uuid",
      "UPDATE users SET team = 'x' WHERE id = current_setting('app.user_id')::uuid",
      "UPDATE users SET email = 'x@y.test'",
      "DELETE FROM users",
      `INSERT INTO terms (company_id, id, surface, normalized, language, kind, source, status)
       VALUES (current_setting('app.company_id')::uuid, gen_random_uuid(), 's', 's', 'en',
         'jargon', 'admin', 'approved')`,
      `INSERT INTO integration_connections (company_id, id, provider, status)
       VALUES (current_setting('app.company_id')::uuid, gen_random_uuid(), 'slack', 'connected')`,
      "SELECT * FROM sign_in_tokens",
      "UPDATE companies SET plan = 'enterprise'",
    ])
      await expect(asApp(ana, sql)).rejects.toMatchObject(denied);
    expect((await asApp(ana, "UPDATE companies SET settings = '{}'")).rowCount).toBe(0);
    expect((await asApp(ana, "SELECT id FROM users")).rows).toEqual([{ id: ana.user_id }]);
  });

  it("never lets one company read or write another's rows", async () => {
    await repo(boss).addTerm(term);
    await repo(boss).startIntegration("company", "slack");
    await repo(ana).startIntegration("me", "google");
    const meeting = await repo(ana).meetingFor({
      calendar_event_id: "uid|1",
      profile: "team",
      language_pair: "en|pt-BR",
    });
    await repo(ana).startSession({ session_id: newUuid(), meeting_id: meeting, mode: "meeting" });
    await repo(ana).addListenerTime({ meeting_id: meeting, seconds: 60, sharedBy: 2 });

    expect((await repo(other).members()).items).toHaveLength(1);
    expect((await repo(other).terms()).items).toEqual([]);
    expect(await repo(other).companyIntegrations()).toEqual([]);
    expect(await repo(other).updateMember(ana.user_id, { status: "deactivated" })).toBeNull();
    // A scope that mixes the two is nobody.
    const mixed = { company_id: other.company_id, user_id: boss.user_id };
    expect(await repo(mixed).account()).toBeNull();
    await expect(repo(mixed).members()).rejects.toMatchObject({ code: "forbidden" });

    for (const table of [
      "users",
      "meetings",
      "sessions",
      "terms",
      "term_senses",
      "integration_connections",
      "listener_help_usage",
    ]) {
      const seen = await asApp(other, `SELECT company_id FROM ${table}`);
      for (const row of seen.rows) expect(row.company_id).toBe(other.company_id);
    }
    expect((await asApp(other, "SELECT id FROM companies")).rows).toEqual([
      { id: other.company_id },
    ]);
    for (const sql of [
      "UPDATE users SET display_name = 'x' WHERE company_id = $1",
      "UPDATE terms SET status = 'rejected' WHERE company_id = $1",
      "UPDATE meetings SET ended_at = now() WHERE company_id = $1",
      "UPDATE companies SET settings = '{}' WHERE id = $1",
      "DELETE FROM integration_connections WHERE company_id = $1",
    ])
      expect((await asApp(other, sql, [boss.company_id])).rowCount).toBe(0);
    await expect(
      asApp(
        other,
        `INSERT INTO meetings (company_id, id, profile, language_pair)
         VALUES ($1, gen_random_uuid(), 'team', 'x')`,
        [boss.company_id],
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // Nor can a row point at a person of another company.
    await expect(
      storage.forUser({ company_id: other.company_id, user_id: ana.user_id }).saveScene({
        session_id: newUuid(),
        language: "en",
        person_name: "a",
        person_role: "b",
        topic_id: "c",
        targets: [],
      }),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("gives admins nobody's personal rows, and members approved terms only", async () => {
    expect(await repo(boss).myIntegrations()).toEqual([]);
    expect(await repo(ana).myIntegrations()).toMatchObject([
      { provider: "google", status: "pending" },
    ]);
    for (const table of ["sessions", "listener_help_usage"])
      expect((await asApp(boss, `SELECT * FROM ${table}`)).rows).toEqual([]);
    expect((await asApp(boss, "SELECT owner_user_id FROM integration_connections")).rows).toEqual([
      { owner_user_id: null },
    ]);
    expect(await repo(ana).listenerSeconds()).toBe(30);
    expect(await repo(boss).listenerSeconds()).toBe(0);

    const proposed = await repo(boss).addTerm({ ...term, surface: "QBR", source: "slack" });
    expect(proposed.status).toBe("proposed");
    await expect(repo(boss).addTerm({ ...term, surface: "atlas!" })).rejects.toMatchObject({
      code: "term_exists",
    });
    expect((await repo(ana).approvedTerms()).map((t) => t.surface)).toEqual(["Atlas"]);
    expect((await asApp(ana, "SELECT * FROM term_senses")).rows).toHaveLength(1);
    expect((await repo(boss).terms({ status: "proposed" })).items).toEqual([proposed]);
    await repo(boss).setTermStatus(proposed.term_id, "approved");
    expect(await repo(ana).approvedTerms()).toHaveLength(2);
    await repo(boss).setTermStatus(proposed.term_id, "rejected");
    expect(await repo(ana).approvedTerms()).toHaveLength(1);
  });

  it("connects team calendars for Enterprise only, and applies the webhook", async () => {
    await expect(repo(other).startIntegration("company", "google")).rejects.toMatchObject({
      code: "forbidden",
    });
    const id = await repo(boss).startIntegration("company", "google");
    expect(await repo(boss).startIntegration("company", "google")).toBe(id);
    expect(await repo(ana).teamCalendars()).toEqual([]);
    const event = (connection: string, by: Scope, external: string | null) => {
      const status = external ? "connected" : "error";
      return storage.signIn.integrationEvent(
        connection,
        by.company_id,
        by.user_id,
        external,
        status,
      );
    };
    expect(await event(id, boss, "ext-1")).toBe(true);
    expect(await event(newUuid(), boss, null)).toBe(false);
    // The tags' company and person must be the connection's.
    expect(await event(id, other, null)).toBe(false);
    expect(await event(id, { ...boss, user_id: other.user_id }, null)).toBe(false);
    const own = await repo(ana).startIntegration("me", "google");
    expect(await event(own, boss, "ext-2")).toBe(false);
    expect(await event(own, { ...ana, company_id: other.company_id }, "ext-2")).toBe(false);
    expect(await event(own, ana, "ext-2")).toBe(true);
    expect(await repo(ana).teamCalendars()).toEqual([
      { integration_id: id, provider: "google", external_id: "ext-1" },
    ]);
    expect(await repo(other).teamCalendars()).toEqual([]);
    expect(await repo(boss).removeIntegration("company", "google")).toBe(true);
    expect(await repo(ana).removeIntegration("me", "google")).toBe(true);
    expect(await repo(ana).removeIntegration("me", "google")).toBe(false);
  });

  it("makes one meeting of one calendar key per company", async () => {
    const key = { calendar_event_id: "k", profile: "team" as const, language_pair: "en|pt-BR" };
    const [a, b] = await Promise.all([repo(ana).meetingFor(key), repo(boss).meetingFor(key)]);
    expect(a).toBe(b);
    expect(await repo(other).meetingFor(key)).not.toBe(a);
    const none = { ...key, calendar_event_id: null };
    expect(await repo(ana).meetingFor(none)).not.toBe(await repo(ana).meetingFor(none));
  });

  it("lets only a person with a session in a meeting end or reopen it", async () => {
    const meeting = await repo(ana).meetingFor({
      calendar_event_id: null,
      profile: "team",
      language_pair: "en|pt-BR",
    });
    const session_id = newUuid();
    await repo(ana).startSession({ session_id, meeting_id: meeting, mode: "meeting" });
    const ended = async () =>
      (await query(urlFor(database), `SELECT ended_at FROM meetings WHERE id = '${meeting}'`))
        .rows[0].ended_at;

    await repo(boss).endMeeting(meeting);
    expect(await ended()).toBeNull();
    await repo(ana).endMeeting(meeting);
    const at = await ended();
    expect(at).not.toBeNull();
    // A session id that is already somebody's makes no row, so it reopens nothing.
    await repo(boss).startSession({ session_id, meeting_id: meeting, mode: "meeting" });
    expect(await ended()).toEqual(at);

    // The policy alone says the same.
    const reopen = async (scope: Scope) =>
      (await asApp(scope, "UPDATE meetings SET ended_at = NULL WHERE id = $1", [meeting])).rowCount;
    expect(await reopen(boss)).toBe(0);
    expect(await reopen(ana)).toBe(1);
  });

  it("keeps settings, and a company's retention for its people's sentences", async () => {
    expect(await repo(ana).settings()).toEqual({
      reports_enabled: true,
      notice_required: false,
      retention_days: 30,
      listener_help_enabled: false,
      listener_help_hours_cap: null,
      report_retention_months: 12,
      audit_retention_months: 24,
    });
    const settings = { ...(await repo(boss).settings()), retention_days: 0 };
    await repo(boss).saveSettings(settings);
    expect(await repo(ana).settings()).toEqual(settings);
    await expect(repo(boss).saveSettings({ ...settings, retention_days: 91 })).rejects.toThrow();
    const sentence = {
      segment_id: newUuid(),
      source: "mic" as const,
      user_id: ana.user_id,
      text: "x",
      language: "en" as const,
      started_at: Date.now(),
      ended_at: Date.now(),
      asr_confidence: null,
    };
    expect(await storage.forUser(ana).saveSentence(newUuid(), sentence)).toBe("not_stored");
    await repo(boss).saveSettings({ ...settings, retention_days: 7 });
    expect(await storage.forUser(ana).saveSentence(newUuid(), sentence)).toBe("stored");
    const kept = await query(
      urlFor(database),
      "SELECT expires_at - ended_at = interval '7 days' AS week FROM utterances WHERE id = $1",
      [sentence.segment_id],
    );
    expect(kept.rows).toEqual([{ week: true }]);
  });

  it("never loses the last admin, even to two at once", async () => {
    const last = { code: "last_admin" };
    await expect(repo(boss).updateMember(boss.user_id, { role: "member" })).rejects.toMatchObject(
      last,
    );
    await expect(
      repo(boss).updateMember(boss.user_id, { status: "deactivated" }),
    ).rejects.toMatchObject(last);
    await expect(
      query(urlFor(database), "DELETE FROM users WHERE id = $1", [boss.user_id]),
    ).rejects.toMatchObject({ constraint: "last_admin" });

    await repo(boss).updateMember(ana.user_id, { role: "admin" });
    const results = await Promise.allSettled([
      repo(boss).updateMember(ana.user_id, { role: "member" }),
      repo(ana).updateMember(boss.user_id, { role: "member" }),
    ]);
    // Under READ COMMITTED, the winner updates its target and the loser either hits the
    // `last_admin` trigger or sees RLS hide the row (`null`) once its own admin role is revoked.
    expect(results.filter((r) => r.status === "fulfilled" && r.value !== null)).toHaveLength(1);
    const loser = results.find((r) => !(r.status === "fulfilled" && r.value !== null));
    if (loser?.status === "rejected") expect(loser.reason).toMatchObject(last);
    else expect(loser).toEqual({ status: "fulfilled", value: null });
    const admins = await query(
      urlFor(database),
      "SELECT id FROM users WHERE company_id = $1 AND role = 'admin' AND status = 'active'",
      [boss.company_id],
    );
    expect(admins.rows).toHaveLength(1);
  });

  it("signs in once with a link, by a hashed token; a deactivated one for data only", async () => {
    expect(await storage.signIn.issueSignIn("nobody@acme.test", "sa-east-1")).toBeNull();
    const link = await storage.signIn.issueSignIn(" BOSS@globex.test ", "sa-east-1");
    expect(link).toMatchObject({ user_id: other.user_id, company_id: other.company_id });
    const token = link?.token as string;
    const stored = await query(
      urlFor(database),
      "SELECT token_hash = sha256($1::bytea) AS hashed FROM sign_in_tokens",
      [Buffer.from(token)],
    );
    expect(stored.rows).toEqual([{ hashed: true }]);
    const twice = await Promise.all([
      storage.signIn.exchangeSignIn(token),
      storage.signIn.exchangeSignIn(token),
    ]);
    expect(twice.filter(Boolean)).toEqual([
      { company_id: other.company_id, user_id: other.user_id, role: "admin", data_only: false },
    ]);
    expect(await storage.signIn.exchangeSignIn("unknown")).toBeNull();

    const late = (await storage.signIn.issueSignIn("boss@globex.test", "sa-east-1"))
      ?.token as string;
    await query(
      urlFor(database),
      `UPDATE sign_in_tokens SET created_at = now() - interval '1 hour',
         expires_at = now() - interval '45 minutes'`,
    );
    expect(await storage.signIn.exchangeSignIn(late)).toBeNull();
    await storage.purgeExpired();
    expect((await query(urlFor(database), "SELECT 1 FROM sign_in_tokens")).rowCount).toBe(0);

    const gone = { ...person("gone"), email: "gone@globex.test" };
    const added = await repo(other).addMember(gone);
    const theirs = (await storage.signIn.issueSignIn("gone@globex.test", "sa-east-1"))
      ?.token as string;
    await repo(other).updateMember(added.user_id, { status: "deactivated" });
    // The link made before stays dead; a new one is for their data only (D-089).
    expect(await storage.signIn.exchangeSignIn(theirs)).toBeNull();
    const closed = await storage.signIn.issueSignIn("gone@globex.test", "sa-east-1");
    expect(closed).toMatchObject({ user_id: added.user_id, data_only: true });
    const stale = (await storage.signIn.issueSignIn("gone@globex.test", "sa-east-1"))
      ?.token as string;
    expect(await storage.signIn.exchangeSignIn(closed?.token as string)).toMatchObject({
      user_id: added.user_id,
      data_only: true,
    });
    // Not once the account is active again.
    await repo(other).updateMember(added.user_id, { status: "active" });
    expect(await storage.signIn.exchangeSignIn(stale)).toBeNull();
    await repo(other).updateMember(added.user_id, { status: "deactivated" });
    expect(await repo(other).colleagues([added.user_id])).toEqual([]);
  });

  it("drops records 12 months old, and keeps the words and the weekly counts (D-090)", async () => {
    const db = urlFor(database);
    const { company_id, user_id } = ana;
    const count = async (table: string, id: string, column = "id") =>
      (await query(db, `SELECT 1 FROM ${table} WHERE ${column} = $1`, [id])).rowCount;
    /** A meeting, a device and a session on it, all that many days ago. */
    async function past(days: number, ended: boolean) {
      const [meeting, device, session] = [newUuid(), newUuid(), newUuid()];
      const when = `now() - interval '${days} days'`;
      await query(
        db,
        `INSERT INTO meetings (company_id, id, profile, language_pair, started_at, ended_at)
         VALUES ($1, $2, 'team', 'en__pt-BR', ${when}, ${ended ? when : "NULL"})`,
        [company_id, meeting],
      );
      await query(
        db,
        `INSERT INTO devices (company_id, id, kind, owner_user_id, name, created_at)
         VALUES ($1, $2, 'desktop', $3, 'd', ${when})`,
        [company_id, device, user_id],
      );
      await query(
        db,
        `INSERT INTO sessions (company_id, id, meeting_id, device_id, user_id, mode, started_at,
           ended_at)
         VALUES ($1, $2, $3, $4, $5, 'meeting', ${when}, ${ended ? when : "NULL"})`,
        [company_id, session, meeting, device, user_id],
      );
      return { meeting, device, session };
    }
    const old = await past(367, true);
    const crashed = await past(367, false);
    const recent = await past(360, true);
    const month = (months: number) =>
      `date_trunc('month', now() - interval '${months} months')::date`;
    for (const months of [13, 12, 2])
      await query(
        db,
        `INSERT INTO listener_help_usage (company_id, user_id, month, meeting_id, seconds)
         VALUES ($1, $2, ${month(months)}, $3, 60)`,
        [company_id, user_id, old.meeting],
      );
    // Devices with no session: one seen lately, one not.
    const [seen, unused] = [newUuid(), newUuid()];
    await query(
      db,
      `INSERT INTO devices (company_id, id, kind, name, created_at, last_seen_at)
       VALUES ($1, $2, 'room', 'seen', now() - interval '2 years', now()),
              ($1, $3, 'room', 'unused', now() - interval '2 years',
               now() - interval '13 months')`,
      [company_id, seen, unused],
    );
    // The word, its moment and its states, of that old session.
    const word = newUuid();
    await query(
      db,
      `INSERT INTO learning_events (company_id, id, user_id, expression, expression_key, language,
         meaning, first_signal, learning_state, state_history, last_moment_at, created_at)
       VALUES ($1, $2, $3, 'old word', 'old word', 'en', 'm', 'code_switch', 'DISCOVERED', '[]',
         now() - interval '367 days', now() - interval '367 days')`,
      [company_id, word, user_id],
    );
    await query(
      db,
      `INSERT INTO word_moments (company_id, id, user_id, session_id, segment_id, expression,
         expression_key, language, signal, at)
       VALUES ($1, $2, $3, $4, $2, 'old word', 'old word', 'en', 'code_switch',
         now() - interval '367 days')`,
      [company_id, newUuid(), user_id, old.session],
    );
    await query(
      db,
      `INSERT INTO insight_weeks (company_id, week_start, figures)
       VALUES ($1, date_trunc('week', now() - interval '3 weeks')::date, '{}')
       ON CONFLICT DO NOTHING`,
      [company_id],
    );
    const weeks = async () => (await count("insight_weeks", company_id, "company_id")) ?? 0;
    const before = await weeks();

    await storage.purgeExpired();
    await storage.purgeExpired();

    for (const gone of [old, crashed]) {
      expect(await count("sessions", gone.session)).toBe(0);
      expect(await count("meetings", gone.meeting)).toBe(0);
      expect(await count("meeting_ends", gone.meeting, "meeting_id")).toBe(0);
      expect(await count("devices", gone.device)).toBe(0);
    }
    expect(await count("sessions", recent.session)).toBe(1);
    expect(await count("meetings", recent.meeting)).toBe(1);
    expect(await count("devices", recent.device)).toBe(1);
    expect([await count("devices", seen), await count("devices", unused)]).toEqual([1, 0]);
    expect(await count("listener_help_usage", old.meeting, "meeting_id")).toBe(1);
    expect(await count("learning_events", word)).toBe(1);
    expect(await count("word_moments", old.session, "session_id")).toBe(1);
    expect(await weeks()).toBeGreaterThanOrEqual(before);
  });

  it("gives an earlier company the domains of its active admins (D-047)", async () => {
    const old = `${database}_domains`;
    await query(adminUrl as string, `CREATE DATABASE ${old}`);
    try {
      await migrate(urlFor(old), { until: "0006_gate_m6.sql" });
      const earlier = newUuid();
      await query(
        urlFor(old),
        `INSERT INTO companies (id, name, plan, region)
         VALUES ('${earlier}', 'Earlier', 'team', 'sa-east-1')`,
      );
      await query(
        urlFor(old),
        `INSERT INTO users (company_id, id, email, display_name, native_language,
           learning_language, role, status)
         VALUES
           ('${earlier}', '${newUuid()}', 'a@earlier.test', 'a', 'en', 'pt-BR', 'admin', 'active'),
           ('${earlier}', '${newUuid()}', 'b@gone.test', 'b', 'en', 'pt-BR', 'admin',
            'deactivated'),
           ('${earlier}', '${newUuid()}', 'c@con.test', 'c', 'en', 'pt-BR', 'member', 'active')`,
      );
      expect(await migrate(urlFor(old))).toEqual([
        "0007_domains.sql",
        "0008_rooms.sql",
        "0009_room_sessions.sql",
        "0010_room_voice.sql",
        "0011_guests.sql",
        "0012_voice.sql",
        "0013_forgetting.sql",
        "0014_gate_m7.sql",
        "0015_audit.sql",
        "0016_insights.sql",
        "0017_shared_lines.sql",
        "0018_data_jobs.sql",
        "0019_guest_data.sql",
        "0020_transcript_reading.sql",
        "0021_orphaned_exports.sql",
        "0022_sso.sql",
        "0023_sso_flows.sql",
        "0024_guest_retention.sql",
        "0025_consent_at_end.sql",
        "0026_insights_bound.sql",
        "0027_closed_account_data.sql",
        "0028_old_records.sql",
        "0029_closed_account_no_export.sql",
        "0030_region_and_retention.sql",
        "0031_audit_retention_delay.sql",
        "0032_es_419_translations.sql",
        "0033_session_recovery.sql",
      ]);
      const taken = await query(urlFor(old), "SELECT email_domains FROM companies");
      expect(taken.rows).toEqual([{ email_domains: ["earlier.test"] }]);
    } finally {
      await query(adminUrl as string, `DROP DATABASE IF EXISTS ${old} WITH (FORCE)`);
    }
  });

  it("upgrades a database with M4 rows, then seeds the development company over it", async () => {
    const old = `${database}_up`;
    await query(adminUrl as string, `CREATE DATABASE ${old}`);
    try {
      await migrate(urlFor(old), { until: "0003_practice_scenes.sql" });
      const [cmp, devAna, stranger] = [devId("cmp_dev"), devId("usr_ana"), newUuid()];
      // Unexpired rows, which no policy of the owner shows: the backfill must still find them.
      for (const user of [devAna, stranger])
        await query(
          urlFor(old),
          `INSERT INTO learning_events (company_id, id, user_id, expression, expression_key,
             language, meaning, first_signal, learning_state, state_history, last_moment_at)
           VALUES ($1, $2, $3, 'umbrella', 'umbrella', 'en', 'x', 'code_switch', 'DISCOVERED',
             '[]', now())`,
          [cmp, newUuid(), user],
        );
      // A company known only by a moment with no owner.
      const lone = newUuid();
      await query(
        urlFor(old),
        `INSERT INTO word_moments (company_id, id, user_id, session_id, segment_id, expression,
           expression_key, language, signal, at)
         VALUES ($1, $2, NULL, $2, $2, 'a', 'a', 'en', 'code_switch', now())`,
        [lone, newUuid()],
      );
      expect(await migrate(urlFor(old))).toEqual([
        "0004_companies.sql",
        "0005_meetings.sql",
        "0006_gate_m6.sql",
        "0007_domains.sql",
        "0008_rooms.sql",
        "0009_room_sessions.sql",
        "0010_room_voice.sql",
        "0011_guests.sql",
        "0012_voice.sql",
        "0013_forgetting.sql",
        "0014_gate_m7.sql",
        "0015_audit.sql",
        "0016_insights.sql",
        "0017_shared_lines.sql",
        "0018_data_jobs.sql",
        "0019_guest_data.sql",
        "0020_transcript_reading.sql",
        "0021_orphaned_exports.sql",
        "0022_sso.sql",
        "0023_sso_flows.sql",
        "0024_guest_retention.sql",
        "0025_consent_at_end.sql",
        "0026_insights_bound.sql",
        "0027_closed_account_data.sql",
        "0028_old_records.sql",
        "0029_closed_account_no_export.sql",
        "0030_region_and_retention.sql",
        "0031_audit_retention_delay.sql",
        "0032_es_419_translations.sql",
        "0033_session_recovery.sql",
      ]);
      const people = await query(urlFor(old), "SELECT status FROM users");
      expect(people.rows).toEqual([{ status: "deactivated" }, { status: "deactivated" }]);
      expect((await query(urlFor(old), "SELECT 1 FROM companies")).rowCount).toBe(2);
      const unforced = await query(
        urlFor(old),
        `SELECT relname FROM pg_class
          WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
            AND relname <> 'schema_migrations' AND NOT (relrowsecurity AND relforcerowsecurity)`,
      );
      expect(unforced.rows).toEqual([]);

      await seedDev(urlFor(old));
      await seedDev(urlFor(old));
      const dev = openStorage({ databaseUrl: urlFor(old, login), retentionDays: 30 });
      const scope = { company_id: cmp, user_id: devAna };
      expect(await dev.forUser(scope).cards()).toHaveLength(1);
      expect(await dev.forCompany(scope).account()).toMatchObject({
        email: "usr_ana@dev.invalid",
        role: "admin",
        status: "active",
      });
      expect((await dev.forCompany(scope).members()).items.map((m) => m.status).sort()).toEqual([
        "active",
        "active",
        "active",
        "deactivated",
      ]);
      await dev.close();
    } finally {
      await query(adminUrl as string, `DROP DATABASE IF EXISTS ${old} WITH (FORCE)`);
    }
  }, 30_000);
});
