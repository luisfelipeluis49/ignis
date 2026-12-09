// Company member, domain, and admin-enforcement rules against a real Postgres (D-047, D-136).
// Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import pg from "pg";
import { newUuid } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { addMember, createCompany } from "../src/storage/operator.ts";
import {
  adminUrl,
  type CompanyHarness,
  companyEnabled,
  createCompanyHarness,
  person,
  query,
  term,
  urlFor,
} from "./company-helpers.ts";

describe.skipIf(!companyEnabled)(
  "company members, domains, and admin rules against Postgres",
  () => {
    let h: CompanyHarness;

    beforeAll(async () => {
      h = await createCompanyHarness("mem");
    });

    afterAll(async () => {
      await h?.close();
    });

    it("counts the seats in use, for admins only (D-136)", async () => {
      const { repo, boss, ana } = h;
      // The admin and Ana at least; guests and deactivated people are not seats.
      expect(await repo(boss).seatsUsed()).toBeGreaterThanOrEqual(2);
      await expect(repo(ana).seatsUsed()).rejects.toThrow("admins only");
    });

    it("lists members for admins, a page at a time", async () => {
      const { repo, boss } = h;
      const first = await repo(boss).members({ limit: 1 });
      expect(first.items).toMatchObject([{ email: "boss@acme.test", role: "admin" }]);
      const second = await repo(boss).members({ limit: 1, cursor: first.next_cursor });
      expect(second).toMatchObject({ items: [{ email: "ana@acme.test" }], next_cursor: null });
    });

    it("tells a member their colleagues' names and languages, never across companies", async () => {
      const { repo, boss, ana, other } = h;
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
      const { repo, boss, other, database } = h;
      await expect(repo(boss).addMember(person("ANA"))).rejects.toMatchObject({
        code: "email_taken",
      });
      await expect(addMember(urlFor(database), other.company_id, person("ANA"))).rejects.toThrow();
    });

    it("holds the application to the company's domains, and not the operator (D-047)", async () => {
      const { repo, boss, database, login } = h;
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
      expect(await repo(boss).updateMember(added.user_id, { status: "deactivated" })).toMatchObject(
        {
          email: "con@contractor.test",
          status: "deactivated",
        },
      );
    });

    it("keeps a domain to one company, and takes no public mail domain (D-047)", async () => {
      const { database, other } = h;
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
      const old = `${h.database}_shared`;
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
        createCompany(urlFor(h.database), {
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
      const { repo, ana } = h;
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
      await expect(repo(ana).removeIntegration("company", "slack")).rejects.toMatchObject(
        forbidden,
      );
    });

    it("enforces the admin rules in the database too", async () => {
      const { asApp, ana } = h;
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
  },
);
