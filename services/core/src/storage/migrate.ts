// Applies storage/migrations/*.sql in name order, once each. Run it with the URL of a user that
// may create roles and owns the database (compose: the superuser; RDS: the master user), never
// with the backend's own:
//   DATABASE_URL=<owner URL> scripts/migrate.sh
//   ... scripts/migrate.sh --dev-login   also makes the local login of the backend and the
//       development company (IGNIS_ENV=dev)
//   APP_DATABASE_URL=<backend URL> ... scripts/migrate.sh --app-login
//       also makes the backend's login: the user and password of that URL, IN ROLE ignis_app.
//       Running it again sets the password again.
// A DATABASE_URL without a user and password takes them from PGUSER and PGPASSWORD.
import { readdir, readFile } from "node:fs/promises";
import { LANGUAGES, type Language } from "@ignis/contracts";
import pg from "pg";
import { loadRegion } from "../config.ts";
import { errorCode } from "../log.ts";
import { seedDev } from "./operator.ts";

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

export interface Login {
  user: string;
  password: string;
}

/** The login named by the backend's DATABASE_URL, or null when it lacks a user or a password. */
export function loginFromUrl(url: string): Login | null {
  try {
    const { username, password } = new URL(url);
    if (!username || !password) return null;
    return { user: decodeURIComponent(username), password: decodeURIComponent(password) };
  } catch {
    return null;
  }
}

// Makes the backend's login, or sets its password again. An existing role is only touched when it
// is already such a login: never the migrator, an owner, a superuser or a BYPASSRLS role.
async function ensureAppLogin(client: pg.Client, { user, password }: Login): Promise<void> {
  const found = await client.query<{ app: boolean }>(
    `SELECT rolname <> current_user AND NOT rolsuper AND NOT rolbypassrls
            AND pg_has_role(oid, 'ignis_app', 'MEMBER')
            AND NOT pg_has_role(oid, 'ignis_owner', 'MEMBER') AS app
       FROM pg_roles WHERE rolname = $1`,
    [user],
  );
  const role = client.escapeIdentifier(user);
  const secret = client.escapeLiteral(password);
  if (!found.rows[0])
    await client.query(`CREATE ROLE ${role} LOGIN PASSWORD ${secret} IN ROLE ignis_app`);
  else if (found.rows[0].app) await client.query(`ALTER ROLE ${role} PASSWORD ${secret}`);
  else throw Object.assign(new Error("not an application login"), { code: "unsafe_role" });
}

/**
 * Returns the names of the migrations it applied. `until` stops after that one (for tests of an
 * upgrade).
 */
export async function migrate(
  databaseUrl: string,
  options: { appLogin?: Login | undefined; until?: string } = {},
): Promise<string[]> {
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  // What a migration reports to the operator, such as domains it removed.
  client.on("notice", ({ message }) => {
    if (message?.startsWith("ignis: ")) console.log(`migrate: ${message.slice(7)}`);
  });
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
    const names = (await readdir(MIGRATIONS))
      .filter((name) => name.endsWith(".sql") && !(options.until && name > options.until))
      .sort();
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
    if (options.appLogin) await ensureAppLogin(client, options.appLogin);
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
  const wantsLogin = process.argv.includes("--app-login");
  const appLogin = wantsLogin
    ? loginFromUrl(process.env.APP_DATABASE_URL ?? "")
    : devLogin
      ? DEV_LOGIN
      : undefined;
  if (appLogin === null || (wantsLogin && devLogin)) {
    console.error(
      "migrate: --app-login needs APP_DATABASE_URL with a user and password, and no --dev-login",
    );
    process.exit(2);
  }
  try {
    const ran = await migrate(url, { appLogin });
    if (devLogin) {
      const region = loadRegion(process.env, "dev");
      const adminEmail = process.env.IGNIS_DEV_ADMIN_EMAIL?.trim();
      const rawLang = process.env.IGNIS_DEV_ADMIN_NATIVE_LANGUAGE?.trim();
      const adminNativeLanguage =
        rawLang && LANGUAGES.includes(rawLang as Language) ? (rawLang as Language) : undefined;
      const seedOptions = {
        ...(adminEmail ? { adminEmail } : {}),
        ...(adminNativeLanguage ? { adminNativeLanguage } : {}),
      };
      await seedDev(url, region, seedOptions);
      if (process.env.IGNIS_DEMO_SEED === "true") {
        const { seedDemoData } = await import("./demo-seed.ts");
        await seedDemoData(url, region, seedOptions);
      }
    }
    console.log(`migrate: ${ran.length ? ran.join(", ") : "nothing to apply"}`);
  } catch (error) {
    // The code only: a message may echo values.
    console.error(`migrate: failed (${errorCode(error)})`);
    process.exit(1);
  }
}
