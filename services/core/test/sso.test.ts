// SSO and SCIM (D-029, D-077) against a real Postgres, with the fake identity service: who may
// sign in, who the directory may create and deactivate, and what the logs hold. Same setup as
// identity.test.ts. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type AuditPage,
  type CompanySso,
  type Member,
  type MembersPage,
  validateAuditPage,
  validateAuthToken,
  validateCompanySso,
  validateErrorBody,
  validateSsoPortalLink,
  validateSsoStarted,
} from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import { webAppPath } from "../src/gateway/signin.ts";
import { SSO_PER_IP } from "../src/gateway/sso.ts";
import type { Email } from "../src/integrations/email.ts";
import { FakeIdentity, IdentityError, signWebhook } from "../src/integrations/identity.ts";
import { MemoryPracticeSessions } from "../src/practice/registry.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { addMember, createCompany } from "../src/storage/operator.ts";
import type { Publisher } from "../src/workers/queue.ts";
import { Client, eventually, KEY, startGateway } from "./helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_sso_${suffix}`;
const login = `ignis_test_sso_app_${suffix}`;
const PASSWORD = "ignis_test_only";
const URL_OF_WEB_APP = "https://app.ignis.test/sign-in";
const WEBHOOK_KEY = "test-only-webhook-secret";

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

const tokenFor = (scope: Scope) => signToken({ ...scope, role: "member" }, KEY, "sa-east-1", "dev");
const codeIn = (email: Email) => /#token=([A-Za-z0-9_-]+)/.exec(email.text)?.[1] ?? "";

describe("the web app's SSO paths", () => {
  it("are its own, and the identity service's webhook is not", () => {
    for (const path of ["auth/sso/start", "auth/sso/exchange", "company/sso/portal-link"])
      expect(webAppPath(`/v1/${path}`)).toBe(true);
    expect(webAppPath("/v1/integrations/workos/webhook")).toBe(false);
    expect(webAppPath("/v1/integrations/webhook")).toBe(false);
  });
});

describe.skipIf(!enabled)("single sign-on and the directory", () => {
  let storage: Storage;
  let acme: Scope;
  let globex: Scope;
  let small: Scope;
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

  const start = async () => {
    const gateway = await startGateway("dev", undefined, {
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
      const response = await fetch(`${gateway.base}${path}`, {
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
    return { ...gateway, call };
  };

  let gateway: Awaited<ReturnType<typeof start>>;
  let boss: string;
  let globexBoss: string;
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
      {
        "x-forwarded-for": ip,
      },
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

  beforeAll(async () => {
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      urlFor(database),
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30 });
    acme = await company("acme", "enterprise");
    globex = await company("globex", "enterprise");
    small = await company("small", "team");
    gateway = await start();
    boss = tokenFor(acme);
    globexBoss = tokenFor(globex);
  }, 30_000);

  afterAll(async () => {
    await gateway?.close();
    await storage?.close();
    await query(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
  });

  it("is for admins of Enterprise companies", async () => {
    const member = await add(acme, "plain@acme.test");
    const asks = (auth: string) => [
      gateway.call("GET", "/v1/company/sso", auth),
      gateway.call("PUT", "/v1/company/sso", auth, { required: false }),
      gateway.call("POST", "/v1/company/sso/portal-link", auth, {}),
    ];
    for (const reply of await Promise.all(asks(member.token))) {
      expect(reply.status).toBe(403);
      expect(reply.body).toMatchObject({ code: "admins_only" });
    }
    for (const reply of await Promise.all(asks(tokenFor(small)))) {
      expect(reply.status).toBe(403);
      expect(reply.body).toMatchObject({ code: "enterprise_only" });
    }
    expect((await gateway.call("GET", "/v1/company/sso", null)).status).toBe(401);
    expect(identity.organizations.size).toBe(0);
  });

  it("is set up through a portal link, and required only once it works", async () => {
    const none = await gateway.call<CompanySso>("GET", "/v1/company/sso", boss);
    expect(none.body).toEqual({ status: "none", required: false, domains: ["acme.test"] });
    expect(validateCompanySso(none.body)).toBe(true);
    const before = await ssoStart("plain@acme.test");
    expect(before.status).toBe(404);
    expect(before.body).toMatchObject({ code: "sso_not_configured" });

    const link = await gateway.call<{ url: string }>(
      "POST",
      "/v1/company/sso/portal-link",
      boss,
      {},
    );
    expect(link.status).toBe(200);
    expect(validateSsoPortalLink(link.body)).toBe(true);
    expect(link.headers.get("cache-control")).toBe("no-store");
    secrets.push(link.body.url);
    expect(identity.organizations.get(orgOf(acme))?.domains).toEqual(["acme.test"]);
    expect(identity.links.at(-1)).toEqual({ organization_id: orgOf(acme), intent: "sso" });
    expect((await gateway.call<CompanySso>("GET", "/v1/company/sso", boss)).body.status).toBe(
      "pending",
    );
    const early = await gateway.call("PUT", "/v1/company/sso", boss, { required: true });
    expect(early.status).toBe(409);
    expect(early.body).toMatchObject({ code: "sso_not_configured" });
    expect((await ssoStart("plain@acme.test")).status).toBe(404);

    expect((await connection(acme, "activated")).status).toBe(204);
    expect((await gateway.call<CompanySso>("GET", "/v1/company/sso", boss)).body.status).toBe(
      "active",
    );
    await gateway.call("POST", "/v1/company/sso/portal-link", boss, {});
    expect(identity.links.at(-1)?.intent).toBe("dsync");
    // Another company sees nothing of it.
    expect((await gateway.call<CompanySso>("GET", "/v1/company/sso", globexBoss)).body).toEqual({
      status: "none",
      required: false,
      domains: ["globex.test"],
    });
    await gateway.call("POST", "/v1/company/sso/portal-link", globexBoss, {});
    expect((await connection(globex, "activated")).status).toBe(204);
  });

  it("signs in a member of the organization's own company, with a state to compare", async () => {
    const started = await ssoStart("anybody@acme.test");
    expect(started.status).toBe(200);
    expect(validateSsoStarted(started.body)).toBe(true);
    const sent = new URL(started.body.redirect_url).searchParams;
    expect(sent.get("organization")).toBe(orgOf(acme));
    expect(sent.get("redirect_uri")).toBe(URL_OF_WEB_APP);
    const state = sent.get("state") as string;
    expect(Buffer.from(state, "base64url").length).toBe(32);
    secrets.push(state, "anybody@acme.test");
    const again = new URL((await ssoStart("anybody@acme.test")).body.redirect_url);
    expect(again.searchParams.get("state")).not.toBe(state);

    const code = granted(acme, "plain@acme.test");
    const signed = await exchange(code);
    expect(signed.status).toBe(200);
    expect(validateAuthToken(signed.body)).toBe(true);
    expect(signed.headers.get("cache-control")).toBe("no-store");
    secrets.push(signed.body.token);
    const me = await gateway.call("GET", "/v1/me", signed.body.token);
    expect(me.body).toMatchObject({ email: "plain@acme.test", company_id: acme.company_id });
    expect((await exchange(code)).status).toBe(401);
    expect((await exchange("made-up")).status).toBe(401);
  });

  it("signs in nobody across companies, by address or by domain", async () => {
    await add(acme, "contractor@agency.test");
    secrets.push("guest@acme.test");
    await gateway.call("POST", "/v1/company/guests", boss, {
      email: "guest@acme.test",
      display_name: "Guest",
      native_language: "en",
      learning_language: "pt-BR",
    });
    expect((await person("guest@acme.test"))?.role).toBe("guest");
    await add(globex, "gil@globex.test");
    const members = async () =>
      Number((await query(urlFor(database), "SELECT count(*) AS n FROM users")).rows[0].n);
    const before = await members();
    const refused = [
      // Globex's provider claiming Acme's people.
      granted(globex, "plain@acme.test"),
      granted(globex, "boss@acme.test"),
      // Acme's provider claiming Globex's.
      granted(acme, "gil@globex.test"),
      // Not on a domain of the company, even though the account is its own.
      granted(acme, "contractor@agency.test"),
      granted(acme, "guest@acme.test"),
      // Nobody: sign-in makes no account.
      granted(acme, "stranger@acme.test"),
      granted("org_unknown", "plain@acme.test"),
    ];
    for (const code of refused) expect((await exchange(code)).status).toBe(401);
    // And with a sign-in of the claiming provider's own organization, so that the person is what
    // is refused.
    for (const email of ["plain@acme.test", "boss@acme.test"]) {
      const code = granted(globex, email);
      expect((await exchange(code, "any@globex.test")).status).toBe(401);
    }
    expect(await members()).toBe(before);
  });

  it("needs the state and the flow secret of one sign-in, once", async () => {
    const code = granted(acme, "plain@acme.test");
    const mine = await begin();
    const other = await begin();
    for (const missing of [
      { code },
      { code, state: mine.state },
      { code, flow_secret: mine.flow_secret },
      { code, ...mine, flow_secret: "" },
    ])
      expect((await redeem(missing)).status).toBe(422);
    for (const wrong of [
      { ...mine, flow_secret: other.flow_secret },
      { ...mine, state: other.state },
      { ...mine, state: "made-up" },
      { ...mine, flow_secret: "made-up" },
    ])
      expect((await redeem({ code, ...wrong })).status).toBe(401);
    // None of those spent the sign-in or the code.
    const signed = await redeem({ code, ...mine });
    expect(signed.status).toBe(200);
    secrets.push(signed.body.token);
    const again = { code: granted(acme, "plain@acme.test"), ...mine };
    expect((await redeem(again)).status).toBe(401);
  });

  it("keeps a sign-in ten minutes, as hashes", async () => {
    const mine = await begin();
    const rows = await query(
      urlFor(database),
      `SELECT f::text AS row, state_hash = sha256(convert_to($1, 'UTF8')) AS ours,
              extract(epoch FROM expires_at - now())::float8 AS seconds FROM sso_flows f`,
      [mine.state],
    );
    const own = rows.rows.find((row) => row.ours);
    expect(own.seconds).toBeGreaterThan(540);
    expect(own.seconds).toBeLessThanOrEqual(600);
    const all = rows.rows.map((row) => row.row).join();
    expect(all).not.toContain(mine.state);
    expect(all).not.toContain(mine.flow_secret);

    await query(urlFor(database), "UPDATE sso_flows SET expires_at = now() - interval '1 second'");
    const code = granted(acme, "plain@acme.test");
    expect((await redeem({ code, ...mine })).status).toBe(401);
    await begin();
    const left = await query(urlFor(database), "SELECT count(*)::int AS n FROM sso_flows");
    expect(left.rows[0].n).toBe(1);
  });

  it("refuses a code of another organization than the sign-in's", async () => {
    const mine = await begin("any@globex.test");
    // A good code for a good person, but the sign-in was Globex's.
    const code = granted(acme, "plain@acme.test");
    expect((await redeem({ code, ...mine })).status).toBe(401);
    const next = { code: granted(globex, "boss@globex.test"), ...mine };
    expect((await redeem(next)).status).toBe(401);
  });

  it("spends the sign-in when the service refuses or cannot be asked", async () => {
    const refused = await begin();
    expect((await redeem({ code: "made-up", ...refused })).status).toBe(401);
    const code = granted(acme, "plain@acme.test");
    expect((await redeem({ code, ...refused })).status).toBe(401);

    const failed = await begin();
    const real = identity.exchange;
    identity.exchange = async () => {
      throw new IdentityError("unreachable");
    };
    try {
      expect((await redeem({ code, ...failed })).status).toBe(503);
    } finally {
      identity.exchange = real;
    }
    expect((await redeem({ code, ...failed })).status).toBe(401);
  });

  it("emails the person after each sign-in, in their own language", async () => {
    const english = await add(acme, "english@acme.test");
    await query(urlFor(database), "UPDATE users SET native_language = 'en' WHERE id = $1", [
      english.user_id,
    ]);
    for (const [email, subject, note] of [
      ["english@acme.test", "New sign-in to Ignis", "contact your company's administrator"],
      ["plain@acme.test", "Novo acesso ao Ignis", "avise o administrador"],
    ] as const) {
      await gateway.signInSettled();
      const sent = mail.length;
      // The provider's spelling of the address is not the one written to.
      const code = granted(acme, email.toUpperCase());
      const flow = await begin();
      const signed = await redeem({ code, ...flow });
      expect(signed.status).toBe(200);
      secrets.push(signed.body.token);
      await gateway.signInSettled();
      expect(mail.length).toBe(sent + 1);
      const message = mail.at(-1) as Email;
      expect(message).toMatchObject({ to: email, subject });
      expect(message.text).toContain(note);
      expect(message.text).toMatch(/\d{4}-\d\d-\d\d \d\d:\d\d UTC/);
      for (const absent of ["http", "@", code, flow.state, flow.flow_secret, signed.body.token])
        expect(message.text).not.toContain(absent);
    }
    // A refused sign-in sends nothing.
    const sent = mail.length;
    expect((await exchange(granted(acme, "stranger@acme.test"))).status).toBe(401);
    await gateway.signInSettled();
    expect(mail.length).toBe(sent);
  });

  it("signs in even when the notice cannot be sent", async () => {
    mailFails = true;
    try {
      const signed = await exchange(granted(acme, "plain@acme.test"));
      expect(signed.status).toBe(200);
      secrets.push(signed.body.token);
      await gateway.signInSettled();
      expect(gateway.logs.join("")).toContain("sso_notice_failed");
    } finally {
      mailFails = false;
    }
  });

  it("limits how often one address may start", async () => {
    const ip = newUuid();
    for (let i = 0; i < SSO_PER_IP; i++) await ssoStart("plain@acme.test", ip);
    expect((await ssoStart("plain@acme.test", ip)).status).toBe(429);
  });

  it("turns magic links off for the company's domains when SSO is required", async () => {
    const asked = mail.length;
    expect((await magicLink("plain@acme.test")).status).toBe(202);
    await eventually(() => expect(mail.length).toBe(asked + 1));
    const issued = codeIn(mail.at(-1) as Email);
    secrets.push(issued);

    const saved = await gateway.call<CompanySso>("PUT", "/v1/company/sso", boss, {
      required: true,
    });
    expect(saved.body).toMatchObject({ status: "active", required: true });

    // The same answer whether or not anybody has the address.
    for (const email of ["plain@acme.test", "nobody@acme.test", "PLAIN@ACME.TEST"]) {
      const reply = await magicLink(email);
      expect(reply.status).toBe(403);
      expect(reply.body).toMatchObject({ code: "sso_required" });
      expect(validateErrorBody(reply.body)).toBe(true);
    }
    // D-089: a deactivated person of that domain gets a data link, with the same answer.
    await add(acme, "left@acme.test");
    await query(urlFor(database), "UPDATE users SET status = 'deactivated' WHERE email = $1", [
      "left@acme.test",
    ]);
    const before = mail.length;
    const closed = await magicLink("left@acme.test");
    expect([closed.status, closed.body]).toEqual([403, (await magicLink("no@acme.test")).body]);
    await eventually(() => expect(mail.length).toBe(before + 1));
    expect(mail.at(-1)?.text).toContain("&for=data");
    const data = codeIn(mail.at(-1) as Email);
    secrets.push(data);
    const entered = await gateway.call("POST", "/v1/auth/magic-link/exchange", null, {
      token: data,
    });
    expect(entered.status).toBe(200);

    // A link made before does not work either, and none is made.
    const old = await gateway.call("POST", "/v1/auth/magic-link/exchange", null, { token: issued });
    expect(old.status).toBe(401);
    expect(await storage.signIn.issueSignIn("plain@acme.test", "sa-east-1")).toBeNull();
    // Other domains are not touched.
    const outside = mail.length;
    expect((await magicLink("contractor@agency.test")).status).toBe(202);
    expect((await magicLink("gil@globex.test")).status).toBe(202);
    await eventually(() => expect(mail.length).toBe(outside + 2));

    // Without an active connection nobody is locked out.
    const begun = await begin("plain@acme.test");
    await connection(acme, "deactivated");
    expect((await magicLink("plain@acme.test")).status).toBe(202);
    expect((await ssoStart("plain@acme.test")).status).toBe(404);
    const late = { code: granted(acme, "plain@acme.test"), ...begun };
    expect((await redeem(late)).status).toBe(401);
    await connection(acme, "activated");
    expect((await magicLink("plain@acme.test")).status).toBe(403);
    await gateway.call("PUT", "/v1/company/sso", boss, { required: false });
    expect((await magicLink("other@acme.test")).status).toBe(202);
  });

  it("takes only webhooks that are signed, fresh and new", async () => {
    const data = { id: "du_sig", organization_id: orgOf(acme), state: "active" };
    const body = { ...data, email: "sig@acme.test" };
    expect((await post("dsync.user.created", body, { key: "another" })).status).toBe(401);
    const old = { signedAt: Date.now() - 10 * 60_000 };
    expect((await post("dsync.user.created", body, old)).status).toBe(401);
    const bare = await gateway.call("POST", "/v1/integrations/workos/webhook", null, "{}");
    expect(bare.status).toBe(401);
    expect(await person("sig@acme.test")).toBeUndefined();

    secrets.push("sig@acme.test");
    expect((await post("dsync.user.created", body, { id: "event_once" })).status).toBe(204);
    expect((await person("sig@acme.test"))?.status).toBe("active");
    // The same event again changes nothing, whatever it now says.
    await post("dsync.user.deleted", body, { id: "event_once" });
    expect((await person("sig@acme.test"))?.status).toBe("active");
    // An organization of nobody's.
    await directory(
      { company_id: newUuid(), user_id: newUuid() },
      "created",
      "du_x",
      "x@acme.test",
    );
    expect(await person("x@acme.test")).toBeUndefined();
  });

  it("creates members from the directory, on the company's own domains only", async () => {
    await directory(acme, "created", "du_new", "new@acme.test", { role: { slug: "admin" } });
    expect(await person("new@acme.test")).toMatchObject({
      company_id: acme.company_id,
      role: "member",
      status: "active",
      display_name: "Dir Person",
    });
    // A second time: nothing new.
    await directory(acme, "updated", "du_new", "new@acme.test");
    for (const email of ["x@globex.test", "x@gmail.com", "x@elsewhere.test"]) {
      await directory(acme, "created", `du_${email}`, email);
      expect(await person(email)).toBeUndefined();
    }
    // Somebody else's account with an address of this domain is not taken over.
    await add(globex, "lent@acme.test");
    await directory(acme, "created", "du_lent", "lent@acme.test");
    expect((await person("lent@acme.test"))?.company_id).toBe(globex.company_id);
    // Nor deactivated.
    await directory(acme, "deleted", "du_lent2", "lent@acme.test");
    expect((await person("lent@acme.test"))?.status).toBe("active");
    // A guest elsewhere gives way (D-066).
    await gateway.call("POST", "/v1/company/guests", globexBoss, {
      email: "visitor@acme.test",
      display_name: "Visitor",
      native_language: "en",
      learning_language: "pt-BR",
    });
    expect((await person("visitor@acme.test"))?.company_id).toBe(globex.company_id);
    await directory(acme, "created", "du_visitor", "visitor@acme.test");
    expect(await person("visitor@acme.test")).toMatchObject({
      company_id: acme.company_id,
      role: "member",
    });
  });

  it("ends access at once when the directory deactivates a person", async () => {
    await directory(acme, "created", "du_gone", "gone@acme.test");
    const gone = (await person("gone@acme.test")) as { id: string };
    const scope = { company_id: acme.company_id, user_id: gone.id };
    const token = tokenFor(scope);
    const session = await gateway.createSession(token);
    const client = await Client.open(session.stream_url, token);
    await practice.create("ses_practice_gone", { ...scope, role: "member" } as Scope);
    expect(practice.all.size).toBe(1);
    await storage.forVoice(scope).consent("test-text");
    // A sentence recognised by voice, to be forgotten with the consent (D-065).
    await query(
      urlFor(database),
      `INSERT INTO recognised_lines (company_id, user_id, segment_id, session_id, ended_at)
       VALUES ($1, $2, gen_random_uuid(), gen_random_uuid(), now())`,
      [acme.company_id, gone.id],
    );

    await directory(acme, "updated", "du_gone", "gone@acme.test", { state: "inactive" });
    await client.closed;
    expect(practice.all.size).toBe(0);
    expect((await gateway.call("GET", "/v1/me", token)).status).toBe(401);
    expect((await person("gone@acme.test"))?.status).toBe("deactivated");
    const kept = await query(
      urlFor(database),
      `SELECT (SELECT count(*) FROM consents WHERE user_id = $1 AND withdrawn_at IS NULL)::int
                AS consents,
              (SELECT count(*) FROM recognised_lines
                WHERE user_id = $1 AND forgotten_at IS NULL)::int AS lines`,
      [gone.id],
    );
    expect(kept.rows[0]).toEqual({ consents: 0, lines: 0 });
    expect((await exchange(granted(acme, "gone@acme.test"))).status).toBe(401);

    // Never reactivated by the directory, even as a new directory user.
    await directory(acme, "updated", "du_gone", "gone@acme.test");
    await directory(acme, "deleted", "du_gone", "gone@acme.test");
    await directory(acme, "created", "du_gone_again", "gone@acme.test");
    expect((await person("gone@acme.test"))?.status).toBe("deactivated");
  });

  it("is not undone by events that arrive late", async () => {
    const stale = { updated_at: new Date(clock).toISOString() };
    await directory(acme, "created", "du_late", "late@acme.test");
    await directory(acme, "updated", "du_late", "late@acme.test", { state: "suspended" });
    // An admin brings them back; the older "inactive" and "active" events say nothing new.
    const { id } = (await person("late@acme.test")) as { id: string };
    await gateway.call("PATCH", `/v1/company/members/${id}`, boss, { status: "active" });
    await directory(acme, "updated", "du_late", "late@acme.test", { ...stale, state: "inactive" });
    expect((await person("late@acme.test"))?.status).toBe("active");

    // Deleted before the creation arrives: the person is not made.
    await directory(acme, "deleted", "du_never", "never@acme.test");
    await directory(acme, "created", "du_never", "never@acme.test", stale);
    expect(await person("never@acme.test")).toBeUndefined();

    // A directory user that was replaced no longer speaks for the person.
    await directory(acme, "created", "du_old", "moved@acme.test");
    await directory(acme, "created", "du_next", "moved@acme.test");
    await directory(acme, "deleted", "du_old", "moved@acme.test");
    expect((await person("moved@acme.test"))?.status).toBe("active");
    await directory(acme, "deleted", "du_next", "moved@acme.test");
    expect((await person("moved@acme.test"))?.status).toBe("deactivated");
  });

  it("deactivates a person it never created, of its own company only", async () => {
    const earlier = await add(acme, "earlier@acme.test");
    await directory(globex, "deleted", "du_theirs", "earlier@acme.test");
    expect((await person("earlier@acme.test"))?.status).toBe("active");
    await directory(acme, "deleted", "du_earlier", "earlier@acme.test");
    expect((await gateway.call("GET", "/v1/me", earlier.token)).status).toBe(401);
  });

  it("never removes the last admin, and keeps roles in Ignis", async () => {
    const second = await add(acme, "second@acme.test", "admin");
    await directory(acme, "updated", "du_second", "second@acme.test", {
      role: { slug: "member" },
    });
    expect((await person("second@acme.test"))?.role).toBe("admin");
    await directory(acme, "deleted", "du_second", "second@acme.test");
    expect((await person("second@acme.test"))?.status).toBe("deactivated");
    expect((await gateway.call("GET", "/v1/me", second.token)).status).toBe(401);

    await directory(acme, "deleted", "du_boss", "boss@acme.test");
    expect(await person("boss@acme.test")).toMatchObject({ role: "admin", status: "active" });
    expect((await gateway.call("GET", "/v1/me", boss)).status).toBe(200);
  });

  it("audits what the directory and the admin did, with ids only", async () => {
    const page = await gateway.call<AuditPage>("GET", "/v1/company/audit", boss);
    expect(validateAuditPage(page.body)).toBe(true);
    const items = page.body.items;
    const of = (action: string, kind: string) =>
      items.filter((e) => e.action === action && e.actor.kind === kind);
    expect(of("member.added", "scim").length).toBeGreaterThan(0);
    expect(of("member.deactivated", "scim").length).toBeGreaterThan(0);
    expect(of("sso.updated", "user").map((e) => e.details)).toEqual(
      expect.arrayContaining([{ required: "true" }, { required: "false" }, { portal: "sso" }]),
    );
    expect(of("sso.updated", "system").map((e) => e.details)).toContainEqual({
      status: "active",
    });
    for (const event of of("member.added", "scim")) expect(event.actor.user_id).toBeNull();
    expect(JSON.stringify(items.map((e) => e.details))).not.toContain("@");
    const members = await gateway.call<MembersPage>("GET", "/v1/company/members", globexBoss);
    expect(members.body.items.map((m: Member) => m.email).join()).not.toContain("new@acme.test");
  });

  it("stops when the company is no longer Enterprise, but still deactivates", async () => {
    await gateway.call("PUT", "/v1/company/sso", boss, { required: true });
    await directory(acme, "created", "du_down", "down@acme.test");
    const begun = await begin("plain@acme.test");
    const setPlan = (plan: string) =>
      query(urlFor(database), "UPDATE companies SET plan = $2 WHERE id = $1", [
        acme.company_id,
        plan,
      ]);
    await setPlan("team");
    try {
      expect((await magicLink("third@acme.test")).status).toBe(202);
      expect((await ssoStart("plain@acme.test")).status).toBe(404);
      const late = { code: granted(acme, "plain@acme.test"), ...begun };
      expect((await redeem(late)).status).toBe(401);
      await directory(acme, "created", "du_after", "after@acme.test");
      expect(await person("after@acme.test")).toBeUndefined();
      await directory(acme, "deleted", "du_down", "down@acme.test");
      expect((await person("down@acme.test"))?.status).toBe("deactivated");
    } finally {
      await setPlan("enterprise");
      await gateway.call("PUT", "/v1/company/sso", boss, { required: false });
    }
  });

  it("keeps the application's role to what row-level security allows", async () => {
    async function asApp(scope: Scope, sql: string) {
      const client = new pg.Client({ connectionString: urlFor(database, login) });
      await client.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.company_id', $1, true)", [scope.company_id]);
        await client.query("SELECT set_config('app.user_id', $1, true)", [scope.user_id]);
        return await client.query(sql);
      } finally {
        await client.end();
      }
    }
    const plain = (await person("plain@acme.test")) as { id: string };
    const member = { company_id: acme.company_id, user_id: plain.id };
    expect((await asApp(member, "SELECT * FROM company_sso")).rowCount).toBe(0);
    expect((await asApp(member, "SELECT * FROM sso_connections")).rowCount).toBe(0);
    expect((await asApp(member, "UPDATE company_sso SET required = true")).rowCount).toBe(0);
    await expect(asApp(member, "SELECT ignis_set_sso_organization('org_x')")).rejects.toThrow();
    const own = await asApp(acme, "SELECT company_id FROM company_sso");
    expect(own.rows).toEqual([{ company_id: acme.company_id }]);
    for (const sql of [
      "SELECT * FROM scim_users",
      "SELECT * FROM sso_events",
      `UPDATE company_sso SET organization_id = '${orgOf(globex)}'`,
      "INSERT INTO sso_connections VALUES (gen_random_uuid(), 'c', true, false, now())",
      // Another company's organization.
      `SELECT ignis_set_sso_organization('${orgOf(globex)}')`,
    ])
      await expect(asApp(acme, sql)).rejects.toThrow();
  });

  it("logs no address, code, state, link or token", () => {
    const all = gateway.logs.join("");
    expect(all).toContain("scim_user");
    for (const secret of [...secrets, WEBHOOK_KEY, URL_OF_WEB_APP, "@acme.test", "sso.invalid"])
      expect(all).not.toContain(secret);
  });
});
