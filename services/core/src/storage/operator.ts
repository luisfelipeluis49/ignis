// What only the database's owner does: making a company with its first admin (D-040), adding a
// person with any address (D-047) and the development seed. Never the backend: these work as
// ignis_owner.
//   DATABASE_URL=<owner URL> scripts/create-company.sh --name "Acme" --plan pilot \
//     --domain acme.example --email admin@acme.example --admin-name "Ana" [--region sa-east-1] \
//     [--native pt-BR] [--learning en]
//   ... scripts/add-member.sh --company <id> --email E --name N [--role member|admin] [--team T]
import { parseArgs } from "node:util";
import { LANGUAGES, type Language, type Role } from "@ignis/contracts";
import pg from "pg";
import { devId } from "../dev/ids.ts";
import { isUuid } from "../ids.ts";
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

export interface NewPerson {
  email: string;
  display_name: string;
  native_language: Language;
  learning_language: Language;
}

export interface NewCompany {
  name: string;
  plan: CompanyPlan;
  region: string;
  /** Verified email domains (D-047): admins add only addresses on them. At least one. */
  domains: string[];
  /** Their address is on one of the domains. */
  admin: NewPerson;
}

type NewMember = NewPerson & { role: Role; team?: string | undefined };

async function insertPerson(client: pg.Client, company_id: string, person: NewMember) {
  const user_id = newUuid();
  const { email, display_name, native_language, learning_language, role, team } = person;
  await client.query(
    `INSERT INTO users (company_id, id, email, display_name, native_language,
       learning_language, role, team)
     VALUES ($1, $2, lower($3), $4, $5, $6, $7, $8)`,
    [
      company_id,
      user_id,
      email.trim(),
      display_name,
      native_language,
      learning_language,
      role,
      team ?? null,
    ],
  );
  return { company_id, user_id };
}

const DOMAIN = /^[a-z0-9-]+([.][a-z0-9-]+)+$/;

const refuse = (code: string) => Object.assign(new Error(code), { code });

export async function createCompany(databaseUrl: string, company: NewCompany) {
  const domains = [...new Set(company.domains.map((domain) => domain.trim().toLowerCase()))];
  if (!domains.length || !domains.every((domain) => DOMAIN.test(domain)))
    throw refuse("invalid_domain");
  const address = company.admin.email.trim().toLowerCase().split("@");
  if (address.length !== 2 || !domains.includes(address[1] as string))
    throw refuse("domain_not_allowed");
  const company_id = newUuid();
  return asOwner(databaseUrl, async (client) => {
    await client.query(
      "INSERT INTO companies (id, name, plan, region, email_domains) VALUES ($1, $2, $3, $4, $5)",
      [company_id, company.name, company.plan, company.region, domains],
    );
    return insertPerson(client, company_id, { ...company.admin, role: "admin" });
  });
}

/** A person with any address, such as a contractor's (D-047). An unknown company fails. */
export function addMember(databaseUrl: string, company_id: string, person: NewMember) {
  return asOwner(databaseUrl, (client) => insertPerson(client, company_id, person));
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
      `INSERT INTO companies (id, name, plan, region, email_domains)
       VALUES ($1, 'Development', 'enterprise', 'sa-east-1', '{dev.invalid}')
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, plan = excluded.plan,
         email_domains = excluded.email_domains`,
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

const language = (value: string) => LANGUAGES.includes(value as Language);
const parsed = <T>(parse: () => T): T | null => {
  try {
    return parse();
  } catch {
    return null;
  }
};
const SHARED = {
  email: { type: "string" },
  native: { type: "string", default: "pt-BR" },
  learning: { type: "string", default: "en" },
} as const;

/** The work of `create-company.sh <args>`, or null when the arguments are wrong. */
function companyCommand(url: string, args: string[]) {
  const values = parsed(
    () =>
      parseArgs({
        args,
        options: {
          ...SHARED,
          name: { type: "string" },
          plan: { type: "string" },
          domain: { type: "string", multiple: true },
          "admin-name": { type: "string" },
          region: { type: "string", default: "sa-east-1" },
        },
      }).values,
  );
  if (
    !values?.name ||
    !values.domain?.length ||
    !values.email?.includes("@") ||
    !values["admin-name"] ||
    !PLANS.includes(values.plan as CompanyPlan) ||
    !language(values.native) ||
    !language(values.learning)
  )
    return null;
  const company: NewCompany = {
    name: values.name,
    plan: values.plan as CompanyPlan,
    region: values.region,
    domains: values.domain,
    admin: {
      email: values.email,
      display_name: values["admin-name"],
      native_language: values.native as Language,
      learning_language: values.learning as Language,
    },
  };
  return () => createCompany(url, company);
}

/** The work of `add-member.sh <args>`, or null when the arguments are wrong. */
function memberCommand(url: string, args: string[]) {
  const values = parsed(
    () =>
      parseArgs({
        args,
        options: {
          ...SHARED,
          company: { type: "string" },
          name: { type: "string" },
          role: { type: "string", default: "member" },
          team: { type: "string" },
        },
      }).values,
  );
  if (
    !values?.company ||
    !isUuid(values.company) ||
    !values.name?.trim() ||
    !/^[^\s@]+@[^\s@]+$/.test(values.email?.trim() ?? "") ||
    (values.role !== "member" && values.role !== "admin") ||
    !language(values.native) ||
    !language(values.learning)
  )
    return null;
  const company = values.company;
  const person: NewMember = {
    email: values.email as string,
    display_name: values.name,
    role: values.role,
    team: values.team,
    native_language: values.native as Language,
    learning_language: values.learning as Language,
  };
  return () => addMember(url, company, person);
}

if (import.meta.main) {
  const usage = [
    "usage: DATABASE_URL=<owner URL> create-company.sh --name N --plan pilot|team|enterprise " +
      "--domain D [--domain D] --email E --admin-name N [--region R] [--native L] [--learning L]",
    "       DATABASE_URL=<owner URL> add-member.sh --company ID --email E --name N " +
      "[--role member|admin] [--native L] [--learning L] [--team T]",
  ].join("\n");
  const url = process.env.DATABASE_URL;
  const args = process.argv.slice(2);
  const adding = args[0] === "add-member";
  const work = url
    ? adding
      ? memberCommand(url, args.slice(1))
      : companyCommand(url, args)
    : null;
  if (!work) {
    console.error(usage);
    process.exit(2);
  }
  try {
    console.log(JSON.stringify(await work()));
  } catch (error) {
    // The code only: a message may echo the address.
    console.error(`${adding ? "add-member" : "create-company"}: failed (${errorCode(error)})`);
    process.exit(1);
  }
}
