import pg from "pg";
import { newUuid, openStorage, type Scope } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";

export const adminUrl = process.env.DATABASE_URL;
export const companyEnabled = Boolean(adminUrl) || process.env.CI === "true";
const PASSWORD = "ignis_test_only";

export function urlFor(db: string, user?: string): string {
  const url = new URL(adminUrl as string);
  url.pathname = `/${db}`;
  if (user) {
    url.username = user;
    url.password = PASSWORD;
  }
  return url.toString();
}

export async function query(url: string, sql: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql, values);
  } finally {
    await client.end();
  }
}

export const person = (name: string, role: "admin" | "member" = "member") => ({
  email: `${name}@acme.test`,
  display_name: name,
  role,
  native_language: "pt-BR" as const,
  learning_language: "en" as const,
});

export const term = {
  surface: "Atlas",
  language: "en" as const,
  kind: "product" as const,
  meaning: "o painel",
  meaning_language: "pt-BR" as const,
  source: "admin" as const,
};

export async function createCompanyHarness(prefix: string) {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_test_co_${prefix}_${suffix}`;
  const login = `ignis_test_co_app_${prefix}_${suffix}`;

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

  await query(adminUrl as string, `CREATE DATABASE ${database}`);
  await migrate(urlFor(database));
  await query(
    adminUrl as string,
    `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
  );
  const storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
  const repo = (scope: Scope) => storage.forCompany(scope);
  const boss = await company("acme");
  const other = await company("globex", "team");
  const added = await repo(boss).addMember(person("Ana"));
  const ana: Scope = { company_id: boss.company_id, user_id: added.user_id };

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

  return {
    database,
    login,
    storage,
    boss,
    ana,
    other,
    repo,
    asApp,
    close: async () => {
      await storage?.close();
      if (!adminUrl) return;
      await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
    },
  };
}

export type CompanyHarness = Awaited<ReturnType<typeof createCompanyHarness>>;
