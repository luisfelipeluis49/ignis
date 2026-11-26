// What only the database's owner does: making a company with its first admin (D-040) and the
// development seed. Never the backend: these work as ignis_owner.
//   DATABASE_URL=<owner URL> scripts/create-company.sh --name "Acme" --plan pilot \
//     --email admin@acme.example --admin-name "Ana" [--region sa-east-1] [--native pt-BR] \
//     [--learning en]
import { parseArgs } from "node:util";
import { LANGUAGES, type Language, type Role } from "@ignis/contracts";
import pg from "pg";
import { devId } from "../dev/ids.ts";
import { errorCode } from "../log.ts";
import type { CompanyPlan } from "./company.ts";
import { newUuid } from "./db.ts";

const PLANS: readonly CompanyPlan[] = ["pilot", "team", "enterprise"];

async function asOwner<T>(databaseUrl: string, work: (client: pg.Client) => Promise<T>) {
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE ignis_owner");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } finally {
    // Ends an unfinished transaction too.
    await client.end();
  }
}

export interface NewCompany {
  name: string;
  plan: CompanyPlan;
  region: string;
  admin: {
    email: string;
    display_name: string;
    native_language: Language;
    learning_language: Language;
  };
}

export function createCompany(databaseUrl: string, company: NewCompany) {
  const company_id = newUuid();
  const user_id = newUuid();
  return asOwner(databaseUrl, async (client) => {
    await client.query("INSERT INTO companies (id, name, plan, region) VALUES ($1, $2, $3, $4)", [
      company_id,
      company.name,
      company.plan,
      company.region,
    ]);
    const { email, display_name, native_language, learning_language } = company.admin;
    await client.query(
      `INSERT INTO users (company_id, id, email, display_name, native_language,
         learning_language, role)
       VALUES ($1, $2, lower($3), $4, $5, $6, 'admin')`,
      [company_id, user_id, email.trim(), display_name, native_language, learning_language],
    );
    return { company_id, user_id };
  });
}

// The people the dev scripts sign tokens for. usr_e2e is scripts/e2e.sh's.
const DEV_PEOPLE: [name: string, display: string, role: Role][] = [
  ["usr_ana", "Ana", "admin"],
  ["usr_ben", "Ben", "member"],
  ["usr_e2e", "E2E", "member"],
];

/** The development company, as often as asked. Takes over the placeholders of a backfill. */
export function seedDev(databaseUrl: string): Promise<void> {
  const company = devId("cmp_dev");
  return asOwner(databaseUrl, async (client) => {
    await client.query(
      `INSERT INTO companies (id, name, plan, region)
       VALUES ($1, 'Development', 'enterprise', 'sa-east-1')
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, plan = excluded.plan`,
      [company],
    );
    for (const [name, display, role] of DEV_PEOPLE)
      await client.query(
        `INSERT INTO users (company_id, id, email, display_name, native_language,
           learning_language, role)
         VALUES ($1, $2, $3, $4, 'pt-BR', 'en', $5)
         ON CONFLICT (id) DO UPDATE SET email = excluded.email,
           display_name = excluded.display_name, role = excluded.role, status = 'active'`,
        [company, devId(name), `${name}@dev.invalid`, display, role],
      );
  });
}

if (import.meta.main) {
  const usage =
    "usage: DATABASE_URL=<owner URL> create-company.sh --name N --plan pilot|team|enterprise " +
    "--email E --admin-name N [--region R] [--native L] [--learning L]";
  const read = () => {
    try {
      return parseArgs({
        args: process.argv.slice(2),
        options: {
          name: { type: "string" },
          plan: { type: "string" },
          email: { type: "string" },
          "admin-name": { type: "string" },
          region: { type: "string", default: "sa-east-1" },
          native: { type: "string", default: "pt-BR" },
          learning: { type: "string", default: "en" },
        },
      }).values;
    } catch {
      return null;
    }
  };
  const values = read();
  const url = process.env.DATABASE_URL;
  const language = (value: string) => LANGUAGES.includes(value as Language);
  if (
    !url ||
    !values?.name ||
    !values.email?.includes("@") ||
    !values["admin-name"] ||
    !PLANS.includes(values.plan as CompanyPlan) ||
    !language(values.native) ||
    !language(values.learning)
  ) {
    console.error(usage);
    process.exit(2);
  }
  try {
    const made = await createCompany(url, {
      name: values.name,
      plan: values.plan as CompanyPlan,
      region: values.region,
      admin: {
        email: values.email,
        display_name: values["admin-name"],
        native_language: values.native as Language,
        learning_language: values.learning as Language,
      },
    });
    console.log(JSON.stringify(made));
  } catch (error) {
    // The code only: a message may echo the address.
    console.error(`create-company: failed (${errorCode(error)})`);
    process.exit(1);
  }
}
