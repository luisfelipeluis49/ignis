import { expect } from "bun:test";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import type { Email } from "../src/integrations/email.ts";
import { FakeIdentity, signWebhook } from "../src/integrations/identity.ts";
import { MemoryPracticeSessions } from "../src/practice/registry.ts";
import { newUuid, openStorage, type Scope } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { addMember, createCompany } from "../src/storage/operator.ts";
import type { Publisher } from "../src/workers/queue.ts";
import { KEY, startGateway } from "./helpers.ts";

export const adminUrl = process.env.DATABASE_URL;
export const ssoEnabled = Boolean(adminUrl) || process.env.CI === "true";
export const URL_OF_WEB_APP = "https://app.ignis.test/sign-in";
export const WEBHOOK_KEY = "test-only-webhook-secret";
const PASSWORD = "ignis_test_only";

export const tokenFor = (scope: Scope) =>
  signToken({ ...scope, role: "member" }, KEY, "sa-east-1", "dev");

export const codeIn = (email: Email) => /#token=([A-Za-z0-9_-]+)/.exec(email.text)?.[1] ?? "";

export async function createSsoHarness(prefix: string) {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_test_sso_${prefix}_${suffix}`;
  const login = `ignis_test_sso_app_${prefix}_${suffix}`;

  function urlFor(db: string, user?: string): string {
    const url = new URL(adminUrl as string);
    url.pathname = `/${db}`;
    if (user) {
      url.username = user;
      url.password = PASSWORD;
    }
    return url.toString();
  }

  async function query(url: string, sql: string, values: unknown[] = []) {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      return await client.query(sql, values);
    } finally {
      await client.end();
    }
  }

  const company = (name: string, plan: "team" | "enterprise") =>
    createCompany(urlFor(database), {
      name,
      plan,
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
  const acme = await company("acme", "enterprise");
  const globex = await company("globex", "enterprise");
  const small = await company("small", "team");

  const identity = new FakeIdentity(WEBHOOK_KEY);
  const practice = new MemoryPracticeSessions();
  const mail: Email[] = [];
  let mailFails = false;
  const secrets: string[] = [];
  const queue: Publisher = {
    publish: async () => {},
    subscribe: async () => {},
    close: async () => {},
  };

  const rawGateway = await startGateway("dev", undefined, {
    people: storagePeople(storage, "sa-east-1"),
    slow: { storage, queue },
    identity,
    practice: { sessions: practice },
    signIn: {
      email: {
        send: async (message) => {
          // The error quotes the address, as a real sender's might.
          if (mailFails) throw new Error(`refused for ${message.to}`);
          mail.push(message);
        },
      },
      url: URL_OF_WEB_APP,
      limiter: memoryRateLimiter(),
    },
  });

  const call = async <T = unknown>(
    method: string,
    path: string,
    auth: string | null,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const response = await fetch(`${rawGateway.base}${path}`, {
      method,
      headers: {
        ...(auth ? { authorization: `Bearer ${auth}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        "x-forwarded-for": newUuid(),
        ...headers,
      },
      ...(body === undefined
        ? {}
        : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    const text = await response.text();
    const type = response.headers.get("content-type") ?? "";
    return {
      status: response.status,
      headers: response.headers,
      body: (type.startsWith("application/json") ? JSON.parse(text) : text) as T,
    };
  };

  const gateway = { ...rawGateway, call };
  const boss = tokenFor(acme);
  const globexBoss = tokenFor(globex);
  const orgOf = (scope: Scope) => `org_fake_${scope.company_id}`;

  let clock = Date.parse("2026-11-26T10:00:00Z");
  const later = () => {
    clock += 1000;
    return new Date(clock).toISOString();
  };

  /** What the service would post, signed as it signs. */
  async function post(
    event: string,
    data: Record<string, unknown>,
    options: { id?: string; key?: string; signedAt?: number } = {},
  ) {
    const raw = JSON.stringify({
      event,
      id: options.id ?? `event_${newUuid()}`,
      created_at: later(),
      data: { updated_at: later(), ...data },
    });
    const signature = signWebhook(raw, options.key ?? WEBHOOK_KEY, options.signedAt);
    secrets.push(signature.split("v1=")[1] as string);
    return gateway.call("POST", "/v1/integrations/workos/webhook", null, raw, {
      "workos-signature": signature,
    });
  }

  const connection = (scope: Scope, change: string, id = `conn_${scope.company_id}`) =>
    post(`connection.${change}`, { id, organization_id: orgOf(scope) });

  async function directory(
    scope: Scope,
    change: "created" | "updated" | "deleted",
    id: string,
    email: string,
    data: Record<string, unknown> = {},
  ) {
    secrets.push(email);
    const reply = await post(`dsync.user.${change}`, {
      id,
      organization_id: orgOf(scope),
      email,
      state: "active",
      first_name: "Dir",
      last_name: "Person",
      ...data,
    });
    expect(reply.status).toBe(204);
  }

  const person = async (email: string) =>
    (
      await query(
        urlFor(database),
        "SELECT id, company_id, role, status, display_name FROM users WHERE email = $1",
        [email],
      )
    ).rows[0] as
      | { id: string; company_id: string; role: string; status: string; display_name: string }
      | undefined;

  async function add(scope: Scope, email: string, role: "member" | "admin" = "member") {
    secrets.push(email);
    const made = await addMember(urlFor(database), scope.company_id, {
      email,
      display_name: email.split("@")[0] as string,
      role,
      native_language: "pt-BR",
      learning_language: "en",
    });
    return { ...made, token: tokenFor(made), email };
  }

  const ssoStart = (email: string, ip = newUuid()) =>
    gateway.call<{ redirect_url: string; flow_secret: string }>(
      "POST",
      "/v1/auth/sso/start",
      null,
      { email },
      { "x-forwarded-for": ip },
    );

  const redeem = (body: Record<string, unknown>) =>
    gateway.call<{ token: string }>("POST", "/v1/auth/sso/exchange", null, body);

  /** A sign-in started by an address of that company: what the browser then holds. */
  async function begin(email = "anybody@acme.test") {
    const reply = await ssoStart(email);
    expect(reply.status).toBe(200);
    const { redirect_url, flow_secret } = reply.body;
    const state = new URL(redirect_url).searchParams.get("state") as string;
    secrets.push(state, flow_secret, email);
    return { state, flow_secret };
  }

  /** The exchange with a sign-in just started, of Acme unless said otherwise. */
  const exchange = async (code: string, from?: string) => redeem({ code, ...(await begin(from)) });

  /** The code the service would redirect with. */
  function granted(scope: Scope | string, email: string) {
    const organization_id = typeof scope === "string" ? scope : orgOf(scope);
    const code = identity.grant({ organization_id, email });
    secrets.push(code, email);
    return code;
  }

  const magicLink = (email: string) =>
    gateway.call<{ code?: string }>("POST", "/v1/auth/magic-link", null, { email });

  async function setupSso(scope: Scope, auth: string) {
    const link = await gateway.call<{ url: string }>(
      "POST",
      "/v1/company/sso/portal-link",
      auth,
      {},
    );
    expect(link.status).toBe(200);
    secrets.push(link.body.url);
    expect((await connection(scope, "activated")).status).toBe(204);
  }

  return {
    database,
    login,
    urlFor,
    query,
    storage,
    acme,
    globex,
    small,
    identity,
    practice,
    mail,
    setMailFails: (value: boolean) => {
      mailFails = value;
    },
    secrets,
    gateway,
    boss,
    globexBoss,
    orgOf,
    getClock: () => clock,
    post,
    connection,
    directory,
    person,
    add,
    ssoStart,
    redeem,
    begin,
    exchange,
    granted,
    magicLink,
    setupSso,
    close: async () => {
      await rawGateway?.close();
      await storage?.close();
      await query(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
    },
  };
}

export type SsoHarness = Awaited<ReturnType<typeof createSsoHarness>>;
