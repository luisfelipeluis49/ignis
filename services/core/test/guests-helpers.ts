import { expect } from "bun:test";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import { type Gateway, KEY, startGateway } from "./helpers.ts";

export const adminUrl = process.env.DATABASE_URL;
export const enabled = Boolean(adminUrl) || process.env.CI === "true";
export const PASSWORD = "ignis_test_only";

export const person = (email: string) => ({
  email,
  display_name: "Gil",
  native_language: "en" as const,
  learning_language: "pt-BR" as const,
});

export async function query(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

export function createGuestsDb(tag: string) {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_test_guests_${tag}_${suffix}`;
  const login = `ignis_test_guests_${tag}_app_${suffix}`;

  function urlFor(db: string, user?: string): string {
    const url = new URL(adminUrl as string);
    url.pathname = `/${db}`;
    if (user) {
      url.username = user;
      url.password = PASSWORD;
    }
    return url.toString();
  }

  let storage: Storage;
  let gateway: Gateway;
  let admin: Scope;
  let member: Scope;
  const limiter = memoryRateLimiter();
  const tokenFor = (scope: Scope) =>
    signToken({ ...scope, role: "member" }, KEY, "sa-east-1", "dev");

  async function call(method: string, path: string, scope: Scope, body?: unknown) {
    const response = await fetch(`${gateway.base}/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${tokenFor(scope)}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  async function init() {
    expect(Boolean(adminUrl), "DATABASE_URL must be set in CI").toBe(true);
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
    admin = await createCompany(urlFor(database), {
      name: "acme",
      plan: "team",
      region: "sa-east-1",
      domains: ["acme.test"],
      admin: { ...person("boss@acme.test"), display_name: "Boss" },
    });
    const added = await storage
      .forCompany(admin)
      .addMember({ ...person("ana@acme.test"), role: "member" });
    member = { company_id: admin.company_id, user_id: added.user_id };
    gateway = await startGateway("dev", undefined, {
      people: storagePeople(storage, "sa-east-1"),
      slow: {
        storage,
        queue: { publish: async () => {}, subscribe: async () => {}, close: async () => {} },
      },
      limiter,
      pageSize: 2,
    });
  }

  async function cleanup() {
    await gateway?.close();
    await storage?.close();
    if (!adminUrl) return;
    await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
  }

  return {
    database,
    login,
    urlFor,
    get storage() {
      return storage;
    },
    get gateway() {
      return gateway;
    },
    get admin() {
      return admin;
    },
    get member() {
      return member;
    },
    limiter,
    call,
    init,
    cleanup,
  };
}
