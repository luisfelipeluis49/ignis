// What only the database's owner does: making a company with its first admin (D-040), adding a
// person with any address (D-047) and the development seed. Never the backend: these work as
// ignis_owner.
//   DATABASE_URL=<owner URL> scripts/create-company.sh --name "Acme" --plan pilot \
//     --domain acme.example --email admin@acme.example --admin-name "Ana" [--region R] \
//     [--native pt-BR] [--learning en]
//   ... scripts/add-member.sh --company <id> --email E --name N [--role member|admin] [--team T]
//   ... scripts/register-device.sh --serial S [--new-code | --new-secret] [--out FILE] (D-061)
import { chmodSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type AuditAction, LANGUAGES, type Language, type Role } from "@ignis/contracts";
import pg from "pg";
import { newCode, newSecret, sha256 } from "../codes.ts";
import { loadRegion } from "../config.ts";
import { devId } from "../dev/ids.ts";
import { isUuid } from "../ids.ts";
import { createLog, errorCode, type Log } from "../log.ts";
import { DEV_REGION } from "../region.ts";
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

// Not stdout: that carries the ids the caller reads.
const operatorLog = createLog((line) => void process.stderr.write(line));

function logReleased(log: Log, company_id: string, count: number) {
  if (count) log("guests_released", { company_id, count });
}

/** The audit entry of what the operator did to a company (D-075), in the same transaction. */
async function operatorAudit(
  client: pg.Client,
  company_id: string,
  action: AuditAction,
  type: string,
  id: string,
  details: Record<string, string> = {},
) {
  await client.query("SELECT ignis_audit_write($1, 'operator', NULL, $2, $3, $4, $5)", [
    company_id,
    action,
    type,
    id,
    JSON.stringify(details),
  ]);
}

async function insertPerson(client: pg.Client, company_id: string, person: NewMember) {
  const user_id = newUuid();
  // A guest elsewhere does not reserve an address of this company's domains (D-066).
  const found = await client.query<{ count: number }>(
    "SELECT ignis_release_guest($1, $2) AS count",
    [company_id, person.email],
  );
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
  await operatorAudit(client, company_id, "member.added", "member", user_id, { role });
  return { made: { company_id, user_id }, released: found.rows[0]?.count ?? 0 };
}

const DOMAIN = /^[a-z0-9-]+([.][a-z0-9-]+)+$/;

const refuse = (code: string) => Object.assign(new Error(code), { code });

/** What the database holds a company's domains to (0014). */
const DOMAIN_REFUSALS: Record<string, string> = {
  company_domains_pkey: "domain_taken",
  public_domain: "public_domain",
};

export async function createCompany(
  databaseUrl: string,
  company: NewCompany,
  log: Log = operatorLog,
) {
  const domains = [...new Set(company.domains.map((domain) => domain.trim().toLowerCase()))];
  if (!domains.length || !domains.every((domain) => DOMAIN.test(domain)))
    throw refuse("invalid_domain");
  const address = company.admin.email.trim().toLowerCase().split("@");
  if (address.length !== 2 || !domains.includes(address[1] as string))
    throw refuse("domain_not_allowed");
  const company_id = newUuid();
  const { made, released } = await asOwner(databaseUrl, async (client) => {
    await client
      .query(
        "INSERT INTO companies (id, name, plan, region, email_domains) VALUES ($1, $2, $3, $4, $5)",
        [company_id, company.name, company.plan, company.region, domains],
      )
      .catch((error: { constraint?: string }) => {
        const code = DOMAIN_REFUSALS[error.constraint ?? ""];
        throw code ? refuse(code) : error;
      });
    return insertPerson(client, company_id, { ...company.admin, role: "admin" });
  });
  logReleased(log, company_id, released);
  return made;
}

/** A person with any address, such as a contractor's (D-047). An unknown company fails. */
export async function addMember(
  databaseUrl: string,
  company_id: string,
  person: NewMember,
  log: Log = operatorLog,
) {
  const { made, released } = await asOwner(databaseUrl, (client) =>
    insertPerson(client, company_id, person),
  );
  logReleased(log, company_id, released);
  return made;
}

export interface RoomUnit {
  serial: string;
  /** To be written to the device; absent when it keeps the one it has. */
  secret?: string;
  /** For the company's admin, once. */
  pairing_code: string;
}

const SERIAL = /^[A-Za-z0-9-]{4,64}$/;

/**
 * A room device at assembly (D-061). Only hashes are stored: what is returned cannot be read
 * again. `reissue` is for a registered unit: it ends its pairing and tokens and makes a new
 * pairing code, and with "secret" a new secret too.
 */
export async function registerRoomUnit(
  databaseUrl: string,
  serial: string,
  reissue?: "code" | "secret",
): Promise<RoomUnit> {
  if (!SERIAL.test(serial)) throw refuse("invalid_serial");
  const secret = reissue === "code" ? undefined : newSecret();
  const hash = secret ? sha256(secret) : null;
  const pairing_code = newCode();
  return asOwner(databaseUrl, async (client) => {
    if (!reissue)
      await client.query(
        "INSERT INTO room_units (serial, secret_hash, pairing_hash) VALUES ($1, $2, $3)",
        [serial, hash, sha256(pairing_code)],
      );
    else {
      const found = await client.query(
        "SELECT device_id, company_id FROM room_units WHERE serial = $1 FOR UPDATE",
        [serial],
      );
      if (!found.rows[0]) throw refuse("unknown_serial");
      const { device_id, company_id } = found.rows[0];
      if (device_id) {
        await client.query("SELECT ignis_unpair($1)", [device_id]);
        await operatorAudit(client, company_id, "device.revoked", "device", device_id);
      }
      await client.query(
        `UPDATE room_units SET pairing_hash = $2, secret_hash = coalesce($3, secret_hash)
          WHERE serial = $1`,
        [serial, sha256(pairing_code), hash],
      );
    }
    return { serial, ...(secret ? { secret } : {}), pairing_code };
  });
}

// The people the dev scripts sign tokens for. usr_e2e is scripts/e2e.sh's.
const DEV_PEOPLE: [name: string, display: string, role: Role][] = [
  ["usr_ana", "Ana", "admin"],
  ["usr_ben", "Ben", "member"],
  ["usr_e2e", "E2E", "member"],
];

export interface DevSeedOptions {
  adminEmail?: string;
  adminNativeLanguage?: Language;
}

/** The development company, as often as asked. Takes over the placeholders of a backfill. */
export function seedDev(
  databaseUrl: string,
  region = DEV_REGION,
  options: DevSeedOptions = {},
): Promise<void> {
  const company = devId("cmp_dev");
  const adminEmail = options.adminEmail?.trim().toLowerCase() || "usr_ana@dev.invalid";
  const adminNative: Language = options.adminNativeLanguage ?? "pt-BR";
  const adminDomain = adminEmail.split("@")[1];
  const domains =
    adminDomain && adminDomain !== "dev.invalid" ? ["dev.invalid", adminDomain] : ["dev.invalid"];
  return asOwner(databaseUrl, async (client) => {
    await client.query(
      `INSERT INTO companies (id, name, plan, region, email_domains)
       VALUES ($1, 'Development', 'enterprise', $2, $3::text[])
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, plan = excluded.plan,
         region = excluded.region, email_domains = excluded.email_domains`,
      [company, region, domains],
    );
    for (const [name, display, role] of DEV_PEOPLE) {
      const email = name === "usr_ana" ? adminEmail : `${name}@dev.invalid`;
      const nativeLanguage: Language = name === "usr_ana" ? adminNative : "pt-BR";
      await client.query(
        `INSERT INTO users (company_id, id, email, display_name, native_language,
           learning_language, role)
         VALUES ($1, $2, $3, $4, $5, 'en', $6)
         ON CONFLICT (id) DO UPDATE SET email = excluded.email,
           display_name = excluded.display_name, native_language = excluded.native_language,
           learning_language = excluded.learning_language, role = excluded.role, status = 'active'`,
        [company, devId(name), email, display, nativeLanguage, role],
      );
    }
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
          region: { type: "string" },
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
    region: values.region ?? "",
    domains: values.domain,
    admin: {
      email: values.email,
      display_name: values["admin-name"],
      native_language: values.native as Language,
      learning_language: values.learning as Language,
    },
  };
  return async () => {
    // The deployment's region (AWS_REGION): its database holds its own region's companies only.
    const region = loadRegion(process.env, process.env.IGNIS_ENV === "dev" ? "dev" : "prod");
    if (company.region && company.region !== region) throw refuse("wrong_region");
    return createCompany(url, { ...company, region });
  };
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

/** The work of `register-device.sh <args>`, or null when the arguments are wrong. */
function deviceCommand(url: string, args: string[]) {
  const values = parsed(
    () =>
      parseArgs({
        args,
        options: {
          serial: { type: "string" },
          "new-code": { type: "boolean" },
          "new-secret": { type: "boolean" },
          out: { type: "string" },
        },
      }).values,
  );
  if (!values?.serial || !SERIAL.test(values.serial)) return null;
  if (values["new-code"] && values["new-secret"]) return null;
  if (values.out !== undefined && !values.out.trim()) return null;
  const serial = values.serial;
  const reissue = values["new-code"] ? "code" : values["new-secret"] ? "secret" : undefined;
  const out = values.out?.trim();
  return async () => {
    const unit = await registerRoomUnit(url, serial, reissue);
    if (!out) return unit;
    writeFileSync(out, `${JSON.stringify(unit)}\n`, { mode: 0o600 });
    chmodSync(out, 0o600);
    return { serial: unit.serial, written: out };
  };
}

const COMMANDS = { "add-member": memberCommand, "register-device": deviceCommand };

if (import.meta.main) {
  const usage = [
    "usage: DATABASE_URL=<owner URL> create-company.sh --name N --plan pilot|team|enterprise " +
      "--domain D [--domain D] --email E --admin-name N [--region R] [--native L] [--learning L]",
    "       DATABASE_URL=<owner URL> add-member.sh --company ID --email E --name N " +
      "[--role member|admin] [--native L] [--learning L] [--team T]",
    "       DATABASE_URL=<owner URL> register-device.sh --serial S [--new-code | --new-secret] [--out FILE]",
  ].join("\n");
  const url = process.env.DATABASE_URL;
  const args = process.argv.slice(2);
  const name = Object.keys(COMMANDS).find((command) => command === args[0]) as
    | keyof typeof COMMANDS
    | undefined;
  const work = !url ? null : name ? COMMANDS[name](url, args.slice(1)) : companyCommand(url, args);
  if (!work) {
    console.error(usage);
    process.exit(2);
  }
  try {
    console.log(JSON.stringify(await work()));
  } catch (error) {
    // The code only: a message may echo the address.
    console.error(`${name ?? "create-company"}: failed (${errorCode(error)})`);
    process.exit(1);
  }
}
