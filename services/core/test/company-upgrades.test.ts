// Company schema upgrades from M4/M6 and development seeding against a real Postgres (D-047).
// Skipped without DATABASE_URL, except in CI.
import { describe, expect, it } from "bun:test";
import { devId } from "../src/dev/ids.ts";
import { newUuid, openStorage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { seedDev } from "../src/storage/operator.ts";
import { adminUrl, companyEnabled, query, urlFor } from "./company-helpers.ts";

const suffix = newUuid().replaceAll("-", "").slice(-12);
const prefix = `ignis_test_co_up_${suffix}`;
const login = `ignis_test_co_up_app_${suffix}`;
const PASSWORD = "ignis_test_only";

describe.skipIf(!companyEnabled)("company upgrades and dev seeding against Postgres", () => {
  it("gives an earlier company the domains of its active admins (D-047)", async () => {
    const old = `${prefix}_domains`;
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
    const old = `${prefix}_up`;
    await query(adminUrl as string, `CREATE DATABASE ${old}`);
    try {
      await migrate(urlFor(old), { until: "0003_practice_scenes.sql" });
      await query(
        adminUrl as string,
        `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
      );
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
      await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
    }
  }, 30_000);
});
