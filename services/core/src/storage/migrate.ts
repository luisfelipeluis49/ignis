// Applies storage/migrations/*.sql in name order, once each. Run it with the URL of a user that
// may create roles and owns the database (compose: the superuser; RDS: the master user), never
// with the backend's own:
//   DATABASE_URL=<owner URL> scripts/migrate.sh
//   ... scripts/migrate.sh --dev-login   also makes the local login of the backend (IGNIS_ENV=dev)
import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import { errorCode } from "../log.ts";

const MIGRATIONS = new URL("./migrations/", import.meta.url);

/** DEV ONLY, like the credentials of infra/compose.yaml. Not a secret. */
export const DEV_LOGIN = { user: "ignis_app_dev", password: "ignis_app_dev_only" } as const;

// Roles are shared by the whole server, so another database may have made them already.
// ignis_owner owns the tables; ignis_app is what the backend's login belongs to. Neither can log
// in, and neither is a superuser or bypasses row-level security.
const ROLES = `
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_owner', 'ignis_app'] LOOP
    BEGIN
      EXECUTE format(
        'CREATE ROLE %I NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', name);
    EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
    END;
  END LOOP;
  IF NOT pg_has_role(current_user, 'ignis_owner', 'SET') THEN
    EXECUTE format('GRANT ignis_owner TO %I WITH SET TRUE, INHERIT FALSE', current_user);
  END IF;
END $$;
GRANT USAGE, CREATE ON SCHEMA public TO ignis_owner;
GRANT USAGE ON SCHEMA public TO ignis_app;
`;

/** Returns the names of the migrations it applied. */
export async function migrate(
  databaseUrl: string,
  options: { devLogin?: boolean } = {},
): Promise<string[]> {
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    // One migrator at a time; released when the connection closes.
    await client.query("SELECT pg_advisory_lock(hashtextextended('ignis.migrate', 0))");
    await client.query(ROLES);
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const done = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
    const applied = new Set(done.rows.map((row) => row.name));
    const names = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql")).sort();
    const ran: string[] = [];
    for (const name of names.filter((n) => !applied.has(n))) {
      const sql = await readFile(new URL(name, MIGRATIONS), "utf8");
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL ROLE ignis_owner");
        await client.query(sql);
        await client.query("RESET ROLE");
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
      ran.push(name);
    }
    if (options.devLogin) {
      const found = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [
        DEV_LOGIN.user,
      ]);
      if (found.rowCount === 0)
        await client.query(
          `CREATE ROLE ${DEV_LOGIN.user} LOGIN PASSWORD '${DEV_LOGIN.password}' IN ROLE ignis_app`,
        );
    }
    return ran;
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  const devLogin = process.argv.includes("--dev-login");
  const url = process.env.DATABASE_URL;
  if (!url || (devLogin && process.env.IGNIS_ENV !== "dev")) {
    console.error("migrate: DATABASE_URL is required, and --dev-login needs IGNIS_ENV=dev");
    process.exit(2);
  }
  try {
    const ran = await migrate(url, { devLogin });
    console.log(`migrate: ${ran.length ? ran.join(", ") : "nothing to apply"}`);
  } catch (error) {
    // The code only: a message may echo values.
    console.error(`migrate: failed (${errorCode(error)})`);
    process.exit(1);
  }
}
