// Storage migrations, upgrade paths, and RDS CREATEROLE owner provisioning against a real
// Postgres. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { newUuid, openStorage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import {
  adminUrl,
  ana,
  company,
  createStorageHarness,
  PASSWORD,
  query,
  type StorageHarness,
  session,
  storageEnabled,
  urlFor,
} from "./storage-helpers.ts";

const MIGRATE = new URL("../src/storage/migrate.ts", import.meta.url).pathname;

describe.skipIf(!storageEnabled)("storage migrations and upgrades against Postgres", () => {
  let h: StorageHarness;

  beforeAll(async () => {
    h = await createStorageHarness("mig");
  });

  afterAll(async () => {
    await h?.close();
  });

  it("migrates once", async () => {
    expect(await migrate(urlFor(h.database))).toEqual([]);
  });

  it("removes stored cards with no target when it upgrades", async () => {
    const old = `${h.database}_up`;
    await query(adminUrl as string, `CREATE DATABASE ${old}`);
    try {
      await migrate(urlFor(old), { until: "0001_personal_data.sql" });
      for (const target of [null, ana.user_id])
        await query(
          urlFor(old),
          `INSERT INTO interventions (company_id, id, session_id, segment_id, kind, target_user_id,
             tier, latency_ms, shown, created_at)
           VALUES ($1, $2, $3, $4, 'word_hint', $5, 1, 1, false, now())`,
          [company, newUuid(), session, newUuid(), target],
        );
      expect(await migrate(urlFor(old))).toEqual([
        "0002_intervention_retention.sql",
        "0003_practice_scenes.sql",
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
      const rows = await query(
        urlFor(old),
        `SELECT target_user_id, expires_at - created_at = interval '30 days' AS month
           FROM interventions`,
      );
      expect(rows.rows).toEqual([{ target_user_id: ana.user_id, month: true }]);
    } finally {
      await query(adminUrl as string, `DROP DATABASE IF EXISTS ${old} WITH (FORCE)`);
    }
  }, 30_000);

  // As on RDS: the owner is no superuser, and its URL has no credentials (PGUSER, PGPASSWORD).
  it("migrates as a CREATEROLE database owner and makes the backend's login", async () => {
    const admin = adminUrl as string;
    const master = `ignis_test_master_${h.suffix}`;
    const app = `ignis_test_login_${h.suffix}`;
    const fresh = `${h.database}_rds`;
    // Roles are shared by the server, so they exist already: RDS's master would have made them.
    await query(admin, `CREATE ROLE ${master} LOGIN CREATEROLE PASSWORD '${PASSWORD}'`);
    await query(admin, `GRANT ignis_owner, ignis_app TO ${master} WITH ADMIN TRUE, SET FALSE`);
    await query(admin, `CREATE DATABASE ${fresh} OWNER ${master}`);
    try {
      const bare = new URL(urlFor(fresh));
      bare.username = "";
      bare.password = "";
      const appUrl = new URL(urlFor(fresh));
      appUrl.username = app;
      appUrl.password = "p'w %40 word";
      const run = (backendUrl: URL | string) =>
        Bun.spawnSync([process.execPath, "--no-env-file", "--no-install", MIGRATE, "--app-login"], {
          env: {
            DATABASE_URL: bare.toString(),
            PGUSER: master,
            PGPASSWORD: PASSWORD,
            APP_DATABASE_URL: backendUrl.toString(),
          },
        }).exitCode;
      expect(run(appUrl)).toBe(0);
      expect(run(appUrl)).toBe(0);
      const backend = openStorage({ databaseUrl: appUrl.toString(), retentionDays: 30 });
      expect(await backend.forUser(ana).cards()).toEqual([]);
      await backend.close();
      // Never the owner's own role.
      const own = new URL(appUrl);
      own.username = master;
      expect(run(own)).toBe(1);
      expect(run("postgresql://nopassword@localhost/x")).toBe(2);
    } finally {
      await query(admin, `DROP DATABASE IF EXISTS ${fresh} WITH (FORCE)`);
      await query(admin, `DROP ROLE IF EXISTS ${app}`);
      await query(admin, `DROP ROLE IF EXISTS ${master}`);
    }
  });
});
