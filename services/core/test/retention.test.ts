// A company's report and audit retention (D-096, D-099) against a real Postgres: who may set it,
// what the purge deletes and that it is the company's own only. Same setup as audit.test.ts.
// Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { CompanySettings, ReportBody } from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { createLog } from "../src/log.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import type { Publisher } from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { KEY, startGateway } from "./helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_ret_${suffix}`;
const login = `ignis_test_ret_app_${suffix}`;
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

const body: ReportBody = {
  my_sentences: [],
  mistakes: [],
  words_needed: [],
  went_well: [],
  focus_next: "",
};

const company = (name: string, plan: "team" | "enterprise") =>
  createCompany(urlFor(database), {
    name,
    plan,
    region: "sa-east-1",
    domains: [`${name}.test`],
    admin: {
      email: `boss@${name}.test`,
      display_name: "Boss",
      native_language: "pt-BR",
      learning_language: "en",
    },
  });

describe.skipIf(!enabled)("report and audit retention", () => {
  let storage: Storage;
  let gateway: Awaited<ReturnType<typeof startGateway>>;

  beforeAll(async () => {
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
    const queue: Publisher = {
      publish: async () => {},
      subscribe: async () => {},
      close: async () => {},
    };
    gateway = await startGateway("dev", undefined, {
      people: storagePeople(storage, "sa-east-1"),
      slow: { storage, queue },
    });
  });

  afterAll(async () => {
    await gateway?.close();
    await storage?.close();
    if (!adminUrl) return;
    await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
  });

  const settings = (scope: Scope) => storage.forCompany(scope).settings();

  const save = async (scope: Scope, change: Partial<CompanySettings>) => {
    const response = await fetch(`${gateway.base}/v1/company/settings`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${signToken({ ...scope, role: "member" }, KEY, "sa-east-1", "dev")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ ...(await settings(scope)), ...change }),
    });
    const text = await response.text();
    return { status: response.status, code: text ? JSON.parse(text).code : undefined };
  };

  /** A report made `age` ago, an hour older (`past`) or younger than that. */
  async function report(scope: Scope, months: number, past: boolean): Promise<string> {
    const id = newUuid();
    await query(
      urlFor(database),
      `INSERT INTO conversation_reports (company_id, id, user_id, session_id, body, created_at)
       VALUES ($1, $2, $3, $4, $5,
         now() - make_interval(months => $6) + make_interval(hours => $7))`,
      [scope.company_id, id, scope.user_id, newUuid(), body, months, past ? -1 : 1],
    );
    return id;
  }

  async function entry(scope: Scope, months: number, past: boolean): Promise<string> {
    const id = newUuid();
    await query(
      urlFor(database),
      `INSERT INTO audit_events (company_id, id, at, actor_kind, action, target_type, target_id)
       VALUES ($1, $2, now() - make_interval(months => $3) + make_interval(hours => $4),
         'operator', 'member.added', 'member', $5)`,
      [scope.company_id, id, months, past ? -1 : 1, id],
    );
    return id;
  }

  const left = async (table: "conversation_reports" | "audit_events", ids: string[]) => {
    const found = await query(urlFor(database), `SELECT id FROM ${table} WHERE id = ANY ($1)`, [
      ids,
    ]);
    const kept = new Set(found.rows.map((row) => row.id));
    return ids.map((id) => kept.has(id));
  };

  /** As if the company's audit retention changes so far were `days` older. */
  const daysPass = (scope: Scope, days: number) =>
    query(
      urlFor(database),
      `UPDATE audit_retention_changes SET replaced_at = replaced_at - make_interval(days => $2)
       WHERE company_id = $1`,
      [scope.company_id, days],
    );

  it("is 12 and 24 months, and changing it needs Enterprise", async () => {
    const team = await company("small", "team");
    expect(await settings(team)).toMatchObject({
      report_retention_months: 12,
      audit_retention_months: 24,
    });
    expect((await save(team, { retention_days: 10 })).status).toBe(200);
    for (const change of [{ report_retention_months: 6 }, { audit_retention_months: 36 }])
      expect(await save(team, change)).toEqual({ status: 403, code: "enterprise_only" });
    expect(await settings(team)).toMatchObject({
      report_retention_months: 12,
      audit_retention_months: 24,
    });
  });

  it("keeps to its ranges, in the backend and in the database", async () => {
    const big = await company("ranges", "enterprise");
    for (const change of [
      { report_retention_months: 13 },
      { report_retention_months: -1 },
      { report_retention_months: 1.5 },
      { audit_retention_months: 11 },
      { audit_retention_months: 85 },
    ])
      expect((await save(big, change)).status).toBe(422);
    await expect(
      query(
        urlFor(database),
        `UPDATE companies SET settings = '{"audit_retention_months": 1}' WHERE id = $1`,
        [big.company_id],
      ),
    ).rejects.toMatchObject({ constraint: "companies_retention" });
  });

  it("stays after a company leaves Enterprise, which may only go back to the default", async () => {
    const was = await company("left", "enterprise");
    const chosen = { report_retention_months: 3, audit_retention_months: 60 };
    expect((await save(was, chosen)).status).toBe(200);
    await query(urlFor(database), "UPDATE companies SET plan = 'team' WHERE id = $1", [
      was.company_id,
    ]);
    expect((await save(was, { notice_required: true })).status).toBe(200);
    expect(await settings(was)).toMatchObject(chosen);
    expect((await save(was, { report_retention_months: 1 })).status).toBe(403);
    expect((await save(was, { audit_retention_months: 84 })).status).toBe(403);
    expect((await save(was, { report_retention_months: 12 })).status).toBe(200);
    expect((await save(was, { report_retention_months: 3 })).status).toBe(403);
  });

  it("is applied by the purge to what exists, in that company alone, and audited", async () => {
    const short = await company("short", "enterprise");
    const long = await company("long", "enterprise");
    const usual = await company("usual", "enterprise");

    const reports = {
      short: [await report(short, 2, false), await report(short, 2, true)],
      usual: [await report(usual, 2, true), await report(usual, 12, false)],
      usualOld: await report(usual, 12, true),
    };
    const audits = {
      short: [await entry(short, 12, false), await entry(short, 12, true)],
      long: [await entry(long, 36, true), await entry(long, 84, true)],
      usual: [await entry(usual, 24, false), await entry(usual, 24, true)],
    };

    expect(
      (await save(short, { report_retention_months: 2, audit_retention_months: 12 })).status,
    ).toBe(200);
    expect((await save(long, { audit_retention_months: 84 })).status).toBe(200);

    const log = await storage.forAudit(short).page({ action: "settings.updated" });
    expect(log.items[0]?.details).toEqual({
      report_retention_months: "2",
      audit_retention_months: "12",
    });

    // Past the period, a report is no longer read, purged or not.
    expect((await storage.forUser(short).reports()).map((r) => r.report_id)).toEqual([
      reports.short[0] as string,
    ]);
    expect(await storage.forUser(short).report(reports.short[1] as string)).toBeNull();

    await storage.purgeExpired();
    // A shorter audit period waits 30 days (D-102); a longer one is at once.
    expect(await left("audit_events", audits.short)).toEqual([true, true]);
    expect(await left("audit_events", audits.long)).toEqual([true, false]);
    await daysPass(short, 31);
    await storage.purgeExpired();
    expect(await left("conversation_reports", reports.short)).toEqual([true, false]);
    expect(await left("conversation_reports", reports.usual)).toEqual([true, true]);
    expect(await left("conversation_reports", [reports.usualOld])).toEqual([false]);
    expect(await left("audit_events", audits.short)).toEqual([true, false]);
    expect(await left("audit_events", audits.long)).toEqual([true, false]);
    expect(await left("audit_events", audits.usual)).toEqual([true, false]);
  });

  it("keeps the longest audit period of the last 30 days through several changes", async () => {
    const many = await company("several", "enterprise");
    // 50, 36 and 13 months old, each just inside what some value here keeps.
    const ids = [
      await entry(many, 50, false),
      await entry(many, 36, false),
      await entry(many, 13, false),
    ];
    const kept = async () => {
      await storage.purgeExpired();
      return left("audit_events", ids);
    };
    expect((await save(many, { audit_retention_months: 60 })).status).toBe(200);
    await daysPass(many, 100);
    expect((await save(many, { audit_retention_months: 48 })).status).toBe(200);
    await daysPass(many, 20);
    expect((await save(many, { audit_retention_months: 12 })).status).toBe(200);
    // 60 was replaced 20 days ago: it still counts. The reply shows what was chosen.
    expect(await settings(many)).toMatchObject({ audit_retention_months: 12 });
    expect(await kept()).toEqual([true, true, true]);
    // Now 31 days ago: 48, in force until 11 days ago, is the longest.
    await daysPass(many, 11);
    expect(await kept()).toEqual([false, true, true]);
    await daysPass(many, 20);
    expect(await kept()).toEqual([false, false, false]);
    const changes = await query(
      urlFor(database),
      "SELECT count(*)::int AS n FROM audit_retention_changes WHERE company_id = $1",
      [many.company_id],
    );
    expect(changes.rows[0].n).toBe(0);
  });

  it("is not shortened by leaving Enterprise, nor at once by the default after it", async () => {
    const gone = await company("downgraded", "enterprise");
    expect((await save(gone, { audit_retention_months: 84 })).status).toBe(200);
    const old = await entry(gone, 36, false);
    await query(urlFor(database), "UPDATE companies SET plan = 'team' WHERE id = $1", [
      gone.company_id,
    ]);
    await daysPass(gone, 31);
    await storage.purgeExpired();
    expect(await left("audit_events", [old])).toEqual([true]);
    expect((await save(gone, { audit_retention_months: 24 })).status).toBe(200);
    await storage.purgeExpired();
    expect(await left("audit_events", [old])).toEqual([true]);
    await daysPass(gone, 31);
    await storage.purgeExpired();
    expect(await left("audit_events", [old])).toEqual([false]);
  });

  it("lets the application neither write nor remove what it replaced", async () => {
    const own = await company("history", "enterprise");
    expect((await save(own, { audit_retention_months: 36 })).status).toBe(200);
    const client = new pg.Client({ connectionString: urlFor(database, login) });
    await client.connect();
    try {
      await client.query("SELECT set_config('app.company_id', $1, false)", [own.company_id]);
      await client.query("SELECT set_config('app.user_id', $1, false)", [own.user_id]);
      for (const sql of [
        "DELETE FROM audit_retention_changes",
        "UPDATE audit_retention_changes SET months = 12",
        `INSERT INTO audit_retention_changes (company_id, months)
         VALUES (current_setting('app.company_id')::uuid, 12)`,
      ])
        await expect(client.query(sql)).rejects.toMatchObject({ code: "42501" });
    } finally {
      await client.end();
    }
  });

  it("with 0 months writes no report and purges the ones there are", async () => {
    const none = await company("none", "enterprise");
    const other = await company("other", "enterprise");
    const mine = await report(none, 0, true);
    const theirs = await report(other, 0, true);
    expect((await save(none, { report_retention_months: 0 })).status).toBe(200);
    expect(await storage.forUser(none).reports()).toEqual([]);

    const session = newUuid();
    await storage.forCompany(none).startSession({
      session_id: session,
      meeting_id: null,
      mode: "meeting",
    });
    expect(await storage.forUser(none).saveReport(session, body)).toEqual({
      report_id: null,
      created: false,
    });

    let asked = 0;
    const handle = slowPath({
      storage,
      model: {
        report: async () => {
          asked++;
          return body;
        },
      } as never,
      log: createLog(() => {}),
    });
    await handle(
      {
        type: "stopped",
        scope: none,
        session_id: session,
        mode: "meeting",
        learning_language: "en",
        native_language: "pt-BR",
        proposals: [],
        heard: [],
        quotes: true,
        sentences: [1, 2, 3, 4].map(() => ({
          segment_id: newUuid(),
          text: "we ship the build today",
          language: "en" as const,
          words: [],
        })),
        words_needed: [],
      },
      async () => {},
    );
    expect(asked).toBe(0);

    await storage.purgeExpired();
    expect(await left("conversation_reports", [mine, theirs])).toEqual([false, true]);
  });

  it("is one company's: another's admin changes nothing of it", async () => {
    const a = await company("mine", "enterprise");
    const b = await company("yours", "enterprise");
    expect((await save(a, { report_retention_months: 0 })).status).toBe(200);
    expect(await settings(b)).toMatchObject({ report_retention_months: 12 });
    const client = new pg.Client({ connectionString: urlFor(database, login) });
    await client.connect();
    try {
      await client.query("SELECT set_config('app.company_id', $1, false)", [a.company_id]);
      await client.query("SELECT set_config('app.user_id', $1, false)", [a.user_id]);
      const changed = await client.query(
        `UPDATE companies SET settings = '{"report_retention_months": 0}' WHERE id = $1`,
        [b.company_id],
      );
      expect(changed.rowCount).toBe(0);
    } finally {
      await client.end();
    }
  });
});
