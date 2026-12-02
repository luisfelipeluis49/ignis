import { expect } from "bun:test";
import { type Member, type MemberCreateRequest, validateMember } from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import type { Email } from "../src/integrations/email.ts";
import { newUuid, openStorage, type Scope } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import type { Job, Publisher } from "../src/workers/queue.ts";
import { eventually, KEY, startGateway } from "./helpers.ts";

export const adminUrl = process.env.DATABASE_URL;
export const redisUrl = process.env.REDIS_URL;
export const identityEnabled = Boolean(adminUrl && redisUrl) || process.env.CI === "true";
export const URL_OF_WEB_APP = "https://app.ignis.test/sign-in";
const PASSWORD = "ignis_test_only";

export const tokenFor = (scope: Scope) =>
  signToken({ ...scope, role: "member" }, KEY, "sa-east-1", "dev");

export const codeIn = (email: Email) => /#token=([A-Za-z0-9_-]+)/.exec(email.text)?.[1] ?? "";

export async function createIdentityHarness(prefix: string) {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_test_id_${prefix}_${suffix}`;
  const login = `ignis_test_id_app_${prefix}_${suffix}`;

  function urlFor(db: string, user?: string): string {
    const url = new URL(adminUrl as string);
    url.pathname = `/${db}`;
    if (user) {
      url.username = user;
      url.password = PASSWORD;
    }
    return url.toString();
  }

  async function query(url: string, sql: string) {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      return await client.query(sql);
    } finally {
      await client.end();
    }
  }

  const company = (name: string) =>
    createCompany(urlFor(database), {
      name,
      plan: "team",
      region: "sa-east-1",
      domains: [`${name}.test`],
      admin: {
        email: `boss@${name}.test`,
        display_name: `Boss of ${name}`,
        native_language: "pt-BR",
        learning_language: "en",
      },
    });

  await query(adminUrl as string, `CREATE DATABASE ${database}`);
  await migrate(urlFor(database));
  await query(
    urlFor(database),
    `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
  );
  const storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30 });
  const boss = await company("acme");
  const other = await company("other");

  const mail: Email[] = [];
  const jobs: Job[] = [];
  const queue: Publisher = {
    publish: async (job) => void jobs.push(job),
    subscribe: async () => {},
    close: async () => {},
  };

  const start = async (email = true) => {
    const gateway = await startGateway("dev", undefined, {
      people: storagePeople(storage, "sa-east-1"),
      slow: { storage, queue },
      signIn: {
        email: email ? { send: async (message) => void mail.push(message) } : null,
        url: URL_OF_WEB_APP,
        otherOrigins: new Set(["https://app.other.test"]),
        limiter: memoryRateLimiter(),
      },
    });
    const call = async <T = unknown>(
      method: string,
      path: string,
      auth: string | null,
      body?: unknown,
      ip?: string,
    ) => {
      const response = await fetch(`${gateway.base}${path}`, {
        method,
        headers: {
          ...(auth ? { authorization: `Bearer ${auth}` } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(ip ? { "x-forwarded-for": ip } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      const type = response.headers.get("content-type") ?? "";
      return {
        status: response.status,
        headers: response.headers,
        body: (type.startsWith("application/json") ? JSON.parse(text) : text) as T,
      };
    };
    return { ...gateway, call };
  };

  const gateway = await start();
  const admin = tokenFor(boss);

  const add = async (name: string, change: Partial<MemberCreateRequest> = {}) => {
    const reply = await gateway.call<Member>("POST", "/v1/company/members", admin, {
      email: `${name}@acme.test`,
      display_name: name,
      role: "member",
      native_language: "pt-BR",
      learning_language: "en",
      ...change,
    });
    expect(reply.status).toBe(201);
    expect(validateMember(reply.body)).toBe(true);
    const scope = { company_id: boss.company_id, user_id: reply.body.user_id };
    return { scope, token: tokenFor(scope), email: reply.body.email };
  };

  const deactivate = (user_id: string) =>
    gateway.call("PATCH", `/v1/company/members/${user_id}`, admin, { status: "deactivated" });

  /** The mail sent to an address by one request. */
  async function link(email: string, ip = newUuid()): Promise<string> {
    const before = mail.length;
    const reply = await gateway.call("POST", "/v1/auth/magic-link", null, { email }, ip);
    expect(reply.status).toBe(202);
    await eventually(() => expect(mail.length).toBe(before + 1));
    return codeIn(mail[before] as Email);
  }

  const exchange = (token: string, ip = newUuid()) =>
    gateway.call<{ token: string; expires_at: string }>(
      "POST",
      "/v1/auth/magic-link/exchange",
      null,
      { token },
      ip,
    );

  return {
    suffix,
    database,
    login,
    urlFor,
    storage,
    boss,
    other,
    mail,
    jobs,
    gateway,
    admin,
    start,
    add,
    deactivate,
    link,
    exchange,
    close: async () => {
      await gateway?.close();
      await storage?.close();
      await query(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
    },
  };
}

export type IdentityHarness = Awaited<ReturnType<typeof createIdentityHarness>>;
