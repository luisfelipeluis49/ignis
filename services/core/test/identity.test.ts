// Sign-in, who may do what, and what the logs hold (D-036, D-037, D-043), against a real Postgres
// and Valkey. Same setup as company.test.ts. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Member,
  type MemberCreateRequest,
  type MembersPage,
  validateCompanySettings,
  validateErrorBody,
  validateMe,
  validateMember,
  validateMembersPage,
} from "@ignis/contracts";
import pg from "pg";
import { FakeAsr } from "../src/asr/fake.ts";
import { signToken } from "../src/auth.ts";
import { loadSignInOrigins } from "../src/config.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter, rateKey, valkeyRateLimiter } from "../src/gateway/ratelimit.ts";
import {
  EXCHANGES_PER_IP,
  EXCHANGES_PER_TOKEN,
  LINKS_PER_EMAIL,
  LINKS_PER_IP,
} from "../src/gateway/signin.ts";
import { createEmail, type Email, FileEmail } from "../src/integrations/email.ts";
import { SesEmail } from "../src/integrations/ses.ts";
import { createLog } from "../src/log.ts";
import { FakeModel } from "../src/models/fake.ts";
import { MemoryPracticeSessions } from "../src/practice/registry.ts";
import { createPracticeServer } from "../src/practice/server.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import { FakeTts } from "../src/tts/fake.ts";
import type { Job, Publisher } from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { Client, eventually, frame, KEY, refused, startGateway } from "./helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
const enabled = Boolean(adminUrl && redisUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_id_${suffix}`;
const login = `ignis_test_id_app_${suffix}`;
const PASSWORD = "ignis_test_only";
const URL_OF_WEB_APP = "https://app.ignis.test/sign-in";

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

describe("rate limit keys", () => {
  it("are keyed with the server's key, and carry nothing of the value", () => {
    const made = rateKey(KEY, "link-email", "ana@acme.test");
    expect(made).toMatch(/^link-email:[0-9a-f]{64}$/);
    expect(rateKey(KEY, "link-email", "ana@acme.test")).toBe(made);
    expect(rateKey(`${KEY}x`, "link-email", "ana@acme.test")).not.toBe(made);
    const bare = createHash("sha256").update("ana@acme.test").digest("hex");
    expect(made).not.toContain(bare);
  });
});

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

const tokenFor = (scope: Scope) => signToken({ ...scope, role: "member" }, KEY, "sa-east-1", "dev");
const codeIn = (email: Email) => /#token=([A-Za-z0-9_-]+)/.exec(email.text)?.[1] ?? "";

describe("other regions' sign-in origins", () => {
  it("are empty by default, and exact https origins otherwise", () => {
    expect(loadSignInOrigins({}).size).toBe(0);
    const two = "https://app.br.test, https://app.eu.test:8443,";
    expect([...loadSignInOrigins({ IGNIS_SIGN_IN_ORIGINS: two })]).toEqual([
      "https://app.br.test",
      "https://app.eu.test:8443",
    ]);
    for (const bad of [
      "*",
      "null",
      "https://*.ignis.test",
      "http://app.br.test",
      "https://app.br.test/",
      "https://app.br.test/sign-in",
      "https://App.br.test",
      "https://app.br.test:443",
      "https://user@app.br.test",
      "app.br.test",
    ])
      expect(() => loadSignInOrigins({ IGNIS_SIGN_IN_ORIGINS: bad })).toThrow(
        "IGNIS_SIGN_IN_ORIGINS",
      );
  });
});

describe("the mail sender", () => {
  const file = { IGNIS_DEV_MAIL_FILE: "mail.jsonl" };
  const ses = {
    IGNIS_EMAIL_FROM: "no-reply@ignis.invalid",
    AWS_REGION: "sa-east-1",
    IGNIS_EMAIL_CONFIGURATION_SET: "ignis-test-mail",
  };

  it("only writes to a file in dev, whatever else is set", () => {
    expect(createEmail({ IGNIS_ENV: "dev", ...file, ...ses })).toBeInstanceOf(FileEmail);
    expect(createEmail({ IGNIS_ENV: "dev", ...ses })).toBeNull();
  });

  it("is SES outside dev, once it has a sender, a region and a configuration set", () => {
    for (const IGNIS_ENV of ["staging", "prod"]) {
      expect(createEmail({ IGNIS_ENV, ...ses })).toBeInstanceOf(SesEmail);
      expect(createEmail({ IGNIS_ENV, ...file })).toBeNull();
      // Without the set that requires TLS, as without the rest, nothing is sent.
      for (const missing of Object.keys(ses))
        expect(createEmail({ IGNIS_ENV, ...ses, [missing]: undefined })).toBeNull();
    }
    expect(createEmail({ ...ses })).toBeNull();
  });

  it("asks SES to send as its API describes, against a local imitation", async () => {
    const asked: { method: string; path: string; signed: string; body: unknown }[] = [];
    let status = 200;
    const imitation = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        asked.push({
          method: request.method,
          path: new URL(request.url).pathname,
          signed: request.headers.get("authorization") ?? "",
          body: await request.json(),
        });
        return status === 200
          ? Response.json({ MessageId: "m-1" })
          : Response.json(
              { message: "no" },
              { status, headers: { "x-amzn-errortype": "MessageRejected" } },
            );
      },
    });
    const set = ses.IGNIS_EMAIL_CONFIGURATION_SET;
    const sender = new SesEmail(ses.IGNIS_EMAIL_FROM, ses.AWS_REGION, set, {
      endpoint: `http://127.0.0.1:${imitation.port}`,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
      maxAttempts: 1,
    });
    const email = { to: "ana@acme.invalid", subject: "Entrar", text: "link" };
    await sender.send(email);
    expect(asked[0]).toMatchObject({
      method: "POST",
      path: "/v2/email/outbound-emails",
      body: {
        FromEmailAddress: ses.IGNIS_EMAIL_FROM,
        ConfigurationSetName: set,
        Destination: { ToAddresses: [email.to] },
        Content: {
          Simple: {
            Subject: { Data: "Entrar", Charset: "UTF-8" },
            Body: { Text: { Data: "link", Charset: "UTF-8" } },
          },
        },
      },
    });
    expect(asked[0]?.signed).toContain("/sa-east-1/ses/aws4_request");
    status = 400;
    await expect(sender.send(email)).rejects.toMatchObject({ name: "MessageRejected" });
    await imitation.stop(true);
  });
});

describe.skipIf(!enabled)("identity and administration", () => {
  let storage: Storage;
  let boss: Scope;
  let other: Scope;
  const mail: Email[] = [];
  const jobs: Job[] = [];
  const queue: Publisher = {
    publish: async (job) => void jobs.push(job),
    subscribe: async () => {},
    close: async () => {},
  };

  const start = async (email: boolean = true) => {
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

  let gateway: Awaited<ReturnType<typeof start>>;
  let admin: string;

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

  beforeAll(async () => {
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      urlFor(database),
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30 });
    boss = await company("acme");
    other = await company("other");
    gateway = await start();
    admin = tokenFor(boss);
  }, 30_000);

  afterAll(async () => {
    await gateway?.close();
    await storage?.close();
    await query(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
  });

  it("signs in by a link that works once, and tells nothing about unknown addresses", async () => {
    const ana = await add("ana");
    const known = await gateway.call("POST", "/v1/auth/magic-link", null, { email: ana.email });
    await eventually(() => expect(mail.length).toBe(1));
    const unknown = await gateway.call("POST", "/v1/auth/magic-link", null, {
      email: "nobody@acme.test",
    });
    await Bun.sleep(100);
    expect(mail.length).toBe(1);
    const seen = ({ status, body, headers }: typeof known) => ({
      status,
      body,
      headers: [...headers].filter(([name]) => name !== "date"),
    });
    expect(seen(unknown)).toEqual(seen(known));
    expect(known.status).toBe(202);
    expect(known.body).toEqual({});

    const sent = mail[0] as Email;
    const code = codeIn(sent);
    expect(Buffer.from(code, "base64url").length).toBe(32);
    expect(sent.to).toBe(ana.email);
    expect(sent.text).toContain(`${URL_OF_WEB_APP}#token=${code}\n`);
    expect(sent.text).toContain(`\n${code}\n`);

    const signed = await exchange(code);
    expect(signed.status).toBe(200);
    const hours = (Date.parse(signed.body.expires_at) - Date.now()) / 3600_000;
    expect(hours).toBeGreaterThan(11.9);
    expect(hours).toBeLessThanOrEqual(12);
    expect((await exchange(code)).status).toBe(401);
    expect((await exchange("not-a-token")).status).toBe(401);

    const me = await gateway.call("GET", "/v1/me", signed.body.token);
    expect(me.status).toBe(200);
    expect(validateMe(me.body)).toBe(true);

    const all = gateway.logs.join("");
    for (const secret of [code, signed.body.token, ana.email, "nobody@acme.test", URL_OF_WEB_APP])
      expect(all).not.toContain(secret);
  });

  it("lets the web app's origin, and no other, call the web app's routes from a browser", async () => {
    const web = new URL(URL_OF_WEB_APP).origin;
    const send = (path: string, method: string, origin: string) =>
      fetch(`${gateway.base}${path}`, {
        method,
        headers: { origin, "content-type": "application/json", "x-forwarded-for": newUuid() },
        ...(method === "POST" ? { body: '{"token":"x"}' } : {}),
      });
    const allowed = (response: Response) => response.headers.get("access-control-allow-origin");
    const path = "/v1/auth/magic-link/exchange";
    const preflight = await send(path, "OPTIONS", web);
    expect(preflight.status).toBe(204);
    expect(allowed(preflight)).toBe(web);
    const permitted = (name: string) => preflight.headers.get(`access-control-allow-${name}`);
    expect(permitted("headers")).toBe("authorization, content-type");
    expect(permitted("methods")).toContain("DELETE");
    // A refusal too, so that the web app can read it.
    const refusedToken = await send(path, "POST", web);
    expect(refusedToken.status).toBe(401);
    expect(allowed(refusedToken)).toBe(web);
    expect(allowed(await send("/v1/auth/magic-link", "OPTIONS", web))).toBe(web);
    expect(allowed(await send(path, "OPTIONS", "https://elsewhere.test"))).toBeNull();
    expect(allowed(await send(path, "POST", "https://elsewhere.test"))).toBeNull();
    for (const of of ["/v1/me", "/v1/company/terms", "/v1/integrations", "/v1/me/integrations"])
      expect(allowed(await send(of, "OPTIONS", web))).toBe(web);
    expect(allowed(await send("/v1/me", "GET", web))).toBe(web);
    expect(allowed(await send("/v1/me", "GET", "https://elsewhere.test"))).toBeNull();
    // Not a browser's business.
    for (const of of ["/v1/integrations/webhook", "/v1/sessions", "/v1/health"])
      expect(allowed(await send(of, "OPTIONS", web))).toBeNull();
  });

  it("lets another region's web app start a sign-in, and nothing else", async () => {
    const web = new URL(URL_OF_WEB_APP).origin;
    const other = "https://app.other.test";
    const send = (path: string, method: string, origin: string, asked = "POST", ip = newUuid()) =>
      fetch(`${gateway.base}${path}`, {
        method,
        headers: {
          origin,
          "content-type": "application/json",
          "x-forwarded-for": ip,
          ...(method === "OPTIONS" ? { "access-control-request-method": asked } : {}),
        },
        ...(method === "POST"
          ? { body: JSON.stringify({ email: `${newUuid()}@limit.test` }) }
          : {}),
      });
    const cors = (response: Response) =>
      Object.fromEntries(
        [...response.headers].filter(([name]) => name.startsWith("access-control-")),
      );
    for (const path of ["/v1/auth/magic-link", "/v1/auth/sso/start"]) {
      const preflight = await send(path, "OPTIONS", other);
      expect(preflight.status).toBe(204);
      expect(cors(preflight)).toEqual({
        "access-control-allow-origin": other,
        "access-control-allow-methods": "POST",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "600",
      });
      expect(cors(await send(path, "POST", other))).toEqual({
        "access-control-allow-origin": other,
      });
      expect(cors(await send(path, "OPTIONS", other, "DELETE"))).toEqual({});
      expect(cors(await send(path, "GET", other))).toEqual({});
      for (const unlisted of ["https://elsewhere.test", `${other}:8443`, "null"]) {
        expect(cors(await send(path, "OPTIONS", unlisted))).toEqual({});
        expect(cors(await send(path, "POST", unlisted))).toEqual({});
      }
    }
    for (const path of [
      "/v1/auth/magic-link/exchange",
      "/v1/auth/sso/exchange",
      "/v1/me",
      "/v1/company/sso",
      "/v1/auth/magic-link/",
    ]) {
      expect(cors(await send(path, "OPTIONS", other))).toEqual({});
      expect(cors(await send(path, "POST", other))).toEqual({});
    }
    // The own web app keeps its full preflight.
    const own = await send("/v1/auth/magic-link", "OPTIONS", web);
    expect(cors(own)["access-control-allow-headers"]).toBe("authorization, content-type");
    // The limit per caller still holds, and the other web app can read the refusal.
    const ip = "10.0.0.9";
    const ask = () => send("/v1/auth/magic-link", "POST", other, "POST", ip);
    for (let i = 0; i < LINKS_PER_IP; i++) expect((await ask()).status).toBe(202);
    const limited = await ask();
    expect(limited.status).toBe(429);
    expect(cors(limited)).toEqual({ "access-control-allow-origin": other });
  });

  it("limits both sign-in requests per address, per token and per caller", async () => {
    const ask = (email: string, ip: string) =>
      gateway.call("POST", "/v1/auth/magic-link", null, { email }, ip);
    for (let i = 0; i < LINKS_PER_EMAIL; i++)
      expect((await ask("one@limit.test", newUuid())).status).toBe(202);
    const limited = await ask("ONE@limit.test", newUuid());
    expect(limited.status).toBe(429);
    expect(validateErrorBody(limited.body)).toBe(true);
    for (let i = 0; i < LINKS_PER_IP; i++)
      expect((await ask(`${i}@limit.test`, "10.0.0.1")).status).toBe(202);
    expect((await ask("last@limit.test", "10.0.0.1")).status).toBe(429);
    // The nearest proxy's value counts, not what a caller puts before it.
    expect((await ask("last@limit.test", "1.2.3.4, 10.0.0.1")).status).toBe(429);

    for (let i = 0; i < EXCHANGES_PER_TOKEN; i++)
      expect((await exchange("guess")).status).toBe(401);
    expect((await exchange("guess")).status).toBe(429);
    for (let i = 0; i < EXCHANGES_PER_IP; i++)
      expect((await exchange(newUuid(), "10.0.0.2")).status).toBe(401);
    expect((await exchange(newUuid(), "10.0.0.2")).status).toBe(429);
  });

  it("counts in Valkey too", async () => {
    const limiter = valkeyRateLimiter(
      redisUrl as string,
      createLog(() => {}),
      `t-${suffix}`,
    );
    expect(await limiter.take("k", 2)).toBe(true);
    expect(await limiter.take("k", 2)).toBe(true);
    expect(await limiter.take("k", 2)).toBe(false);
    await limiter.close();
  });

  it("answers 503 without a sender, for any address", async () => {
    const quiet = await start(false);
    for (const email of ["boss@acme.test", "nobody@acme.test"])
      expect((await quiet.call("POST", "/v1/auth/magic-link", null, { email })).status).toBe(503);
    await quiet.close();
  });

  it("keeps admin routes to admins, whatever the token claims, and to their company", async () => {
    const mel = await add("mel");
    // A token that claims admin changes nothing: the role is the account's.
    const forged = signToken({ ...mel.scope, role: "admin" }, KEY, "sa-east-1", "dev");
    const settings = (await gateway.call("GET", "/v1/company/settings", admin)).body;
    expect(validateCompanySettings(settings)).toBe(true);
    for (const [method, path, body] of [
      ["GET", "/v1/company/members"],
      ["POST", "/v1/company/members", {}],
      ["PATCH", `/v1/company/members/${boss.user_id}`, { role: "member" }],
      ["GET", "/v1/company/settings"],
      ["PUT", "/v1/company/settings", settings],
    ] as const) {
      const forbidden = await gateway.call(method, path, forged, body);
      expect(forbidden.status).toBe(403);
      expect(validateErrorBody(forbidden.body)).toBe(true);
      expect((await gateway.call(method, path, null, body)).status).toBe(401);
    }

    const list = await gateway.call<MembersPage>("GET", "/v1/company/members", admin);
    expect(validateMembersPage(list.body)).toBe(true);
    expect(list.body.items.map((m) => m.user_id)).toContain(mel.scope.user_id);
    expect(list.body.items.map((m) => m.user_id)).not.toContain(other.user_id);

    const theirs = `/v1/company/members/${mel.scope.user_id}`;
    const outsider = tokenFor(other);
    expect((await gateway.call("PATCH", theirs, outsider, { role: "admin" })).status).toBe(404);
    // A token of one company for a person of another is nobody's.
    const crossed = tokenFor({ company_id: other.company_id, user_id: boss.user_id });
    expect((await gateway.call("GET", "/v1/me", crossed)).status).toBe(401);

    const last = await gateway.call("PATCH", `/v1/company/members/${boss.user_id}`, admin, {
      role: "member",
    });
    expect(last.status).toBe(409);
    expect(validateErrorBody(last.body)).toBe(true);
    expect(last.body).toMatchObject({ code: "last_admin" });
    const taken = await gateway.call("POST", "/v1/company/members", admin, {
      email: "boss@acme.test",
      display_name: "x",
      role: "member",
      native_language: "en",
      learning_language: "pt-BR",
    });
    expect(taken.status).toBe(409);
    expect(validateErrorBody(taken.body)).toBe(true);
    expect(taken.body).toMatchObject({ code: "email_taken" });
    // Outside the company's domains (D-047), whether or not another company has the address.
    for (const email of ["boss@other.test", "x@elsewhere.test", "x@sub.acme.test"]) {
      const outside = await gateway.call("POST", "/v1/company/members", admin, {
        email,
        display_name: "x",
        role: "member",
        native_language: "en",
        learning_language: "pt-BR",
      });
      expect(outside.status).toBe(422);
      expect(validateErrorBody(outside.body)).toBe(true);
      expect(outside.body).toMatchObject({ code: "domain_not_allowed" });
      expect(JSON.stringify(outside.body)).not.toContain(email);
    }
    expect((await gateway.call("PUT", "/v1/company/settings", admin, {})).status).toBe(422);
  });

  it("refuses a deactivated person everywhere, and closes what they had open", async () => {
    const dan = await add("dan");
    const code = await link(dan.email);
    const session = await gateway.createSession(dan.token);
    const client = await Client.open(session.stream_url, dan.token);
    await client.start();
    const second = await gateway.createSession(dan.token);

    expect((await deactivate(dan.scope.user_id)).status).toBe(200);
    expect(await client.closed).toBe(1000);
    expect((await gateway.call("GET", "/v1/me", dan.token)).status).toBe(401);
    expect((await gateway.call("GET", "/v1/me/words", dan.token)).status).toBe(401);
    expect((await gateway.post("/v1/sessions", dan.token)).status).toBe(401);
    expect(await refused(second.stream_url, dan.token)).toBe(401);
    expect((await exchange(code)).status).toBe(401);

    // D-089: a link for their data and nothing else, with the same answer as for anybody.
    const data = await link(dan.email);
    expect(mail.at(-1)?.text).toContain("&for=data");
    expect(mail.at(-1)?.text).not.toContain("desktop");
    const closed = (await exchange(data)).body.token;
    for (const [method, path, body] of [
      ["GET", "/v1/me"],
      ["PATCH", "/v1/me", { display_name: "x" }],
      ["GET", "/v1/me/words"],
      ["GET", "/v1/me/reports"],
      ["GET", "/v1/me/digest"],
      ["GET", "/v1/me/meetings"],
      ["GET", `/v1/meetings/${newUuid()}/transcript`],
      ["GET", "/v1/me/consents/shared_transcript"],
      ["GET", "/v1/me/integrations"],
      ["GET", "/v1/company/members"],
      ["POST", "/v1/company/guests", {}],
      ["POST", `/v1/company/members/${boss.user_id}/delete-data`, { confirm: "delete" }],
      ["POST", "/v1/sessions"],
    ] as const)
      expect([path, (await gateway.call(method, path, closed, body)).status]).toEqual([path, 401]);
    expect(await refused(second.stream_url, closed)).toBe(401);
    // Their own deletion and its job are open; a token from before the deactivation is not.
    const erase = { confirm: "delete" };
    expect((await gateway.call("DELETE", "/v1/me/data", dan.token, erase)).status).toBe(401);
    const accepted = await gateway.call<{ job_id: string }>("DELETE", "/v1/me/data", closed, erase);
    expect(accepted.status).toBe(202);
    const job = `/v1/me/jobs/${accepted.body.job_id}`;
    expect((await gateway.call("GET", job, closed)).status).toBe(200);
    expect((await gateway.call("GET", job, dan.token)).status).toBe(401);
    // No export (D-092).
    expect((await gateway.call("POST", "/v1/me/export", closed, {})).status).toBe(401);

    const practice = createPracticeServer({
      region: "sa-east-1",
      env: "dev",
      signingKey: KEY,
      people: storagePeople(storage, "sa-east-1"),
      sessions: new MemoryPracticeSessions(),
      asr: new FakeAsr(),
      model: new FakeModel(),
      tts: new FakeTts(createLog(() => {})),
      voices: {},
      voiceModels: null,
      scene: async () => {
        throw new Error("not reached");
      },
      log: createLog(() => {}),
      practiceLog: () => {},
    });
    const port = practice.listen("127.0.0.1", 0);
    const stream = `ws://127.0.0.1:${port}/v1/practice/stream?session=x`;
    expect(await refused(stream, dan.token)).toBe(401);
    expect(await refused(stream, closed)).toBe(401);
    await practice.close();
  });

  it("closes the sockets of a person deactivated by another task", async () => {
    const eva = await add("eva");
    const session = await gateway.createSession(eva.token);
    const client = await Client.open(session.stream_url, eva.token);
    await storage.forCompany(boss).updateMember(eva.scope.user_id, { status: "deactivated" });
    await gateway.recheck();
    expect(await client.closed).toBe(1000);
  });

  it("ends the practice of a person who is deactivated while it runs", async () => {
    const pia = await add("pia");
    const sessions = new MemoryPracticeSessions();
    const practice = createPracticeServer({
      region: "sa-east-1",
      env: "dev",
      signingKey: KEY,
      people: storagePeople(storage, "sa-east-1"),
      sessions,
      asr: new FakeAsr(),
      model: new FakeModel(),
      tts: new FakeTts(createLog(() => {})),
      voices: {},
      voiceModels: null,
      scene: async () => {
        throw new Error("not reached");
      },
      log: createLog(() => {}),
      practiceLog: () => {},
    });
    const port = practice.listen("127.0.0.1", 0);
    const session_id = newUuid();
    await sessions.create(session_id, pia.scope);
    const url = `ws://127.0.0.1:${port}/v1/practice/stream?session=${session_id}`;
    const client = await Client.open(url, pia.token);

    await practice.recheck();
    expect(await sessions.find(session_id)).not.toBeNull();
    expect(client.socket.readyState).toBe(WebSocket.OPEN);
    await storage.forCompany(boss).updateMember(pia.scope.user_id, { status: "deactivated" });
    await practice.recheck();
    expect(await client.closed).toBe(1000);
    expect(client.events.at(-1)).toMatchObject({
      type: "session.state",
      payload: { status: "stopped" },
    });
    await practice.close();
  });

  it("uses the person's name and languages, and their changes", async () => {
    const kim = await add("kim", { native_language: "en", learning_language: "pt-BR" });
    const patched = await gateway.call("PATCH", "/v1/me", kim.token, { display_name: "Kim K" });
    expect(patched.body).toMatchObject({ display_name: "Kim K", native_language: "en" });
    expect((await gateway.call("PATCH", "/v1/me", kim.token, { role: "admin" })).status).toBe(422);

    const digest = await gateway.call<{ encouragement: string }>("GET", "/v1/me/digest", kim.token);
    const theirs = await gateway.call<{ encouragement: string }>("GET", "/v1/me/digest", admin);
    expect(digest.body.encouragement).not.toBe(theirs.body.encouragement);

    const session = await gateway.createSession(kim.token);
    const client = await Client.open(session.stream_url, kim.token);
    const state = await client.start();
    expect(state.payload.participants[0]?.display_name).toBe("Kim K");
    jobs.length = 0;
    await gateway.post(`/v1/sessions/${session.session_id}/stop`, kim.token);
    await eventually(() => expect(jobs.at(-1)?.type).toBe("stopped"));
    expect(jobs.at(-1)).toMatchObject({ native_language: "en", learning_language: "pt-BR" });
  });

  it("tells each person whether the chat notice is mandatory (D-046)", async () => {
    const nina = await add("nina");
    const token = tokenFor(nina.scope);
    const settings = (await gateway.call("GET", "/v1/company/settings", admin)).body;
    const notice = async (required: boolean) => {
      const body = { ...(settings as object), notice_required: required };
      expect((await gateway.call("PUT", "/v1/company/settings", admin, body)).status).toBe(200);
      const read = await gateway.call("GET", "/v1/me", token);
      const patched = await gateway.call("PATCH", "/v1/me", token, { display_name: "Nina" });
      for (const reply of [read, patched])
        expect((reply.body as { notice_required: boolean }).notice_required).toBe(required);
    };
    await notice(true);
    await notice(false);
  });

  it("has the workers honour the company's settings", async () => {
    const lia = await add("lia");
    let asked = 0;
    const handle = slowPath({
      storage,
      model: {
        report: async () => {
          asked++;
          return null;
        },
      },
      log: createLog(() => {}),
    });
    const said = (n: number) => ({
      segment_id: newUuid(),
      text: `I finish the slides yesterday ${n}.`,
      language: "en" as const,
    });
    const stopped = (): Job => ({
      type: "stopped",
      scope: lia.scope,
      session_id: newUuid(),
      mode: "meeting",
      learning_language: "en",
      native_language: "pt-BR",
      proposals: [],
      heard: [],
      quotes: true,
      sentences: [1, 2, 3].map((n) => ({ ...said(n), words: [] })),
      words_needed: [],
    });
    const settings = {
      reports_enabled: true,
      notice_required: false,
      retention_days: 30,
      listener_help_enabled: false,
      listener_help_hours_cap: null,
      report_retention_months: 12,
      audit_retention_months: 24,
    };
    const save = (change: Partial<typeof settings>) =>
      gateway.call("PUT", "/v1/company/settings", admin, { ...settings, ...change });

    expect((await save({ reports_enabled: false, retention_days: 0 })).status).toBe(200);
    await handle(stopped(), async () => {});
    expect(asked).toBe(0);
    const sentence = {
      ...said(1),
      source: "mic" as const,
      user_id: lia.scope.user_id,
      started_at: Date.now(),
      ended_at: Date.now(),
      asr_confidence: null,
      mode: "meeting" as const,
    };
    const session_id = newUuid();
    await handle({ type: "sentence", scope: lia.scope, session_id, sentence }, async () => {});
    expect(await storage.forUser(lia.scope).sentences(session_id)).toEqual([]);

    expect((await save({})).status).toBe(200);
    await handle(stopped(), async () => {});
    expect(asked).toBe(1);
  });

  // The real entry point and everything it writes, native code included: sign-in, then what a
  // signed-in person can send.
  it("logs no address, link, token or user text from the running gateway", async () => {
    const SENTINEL = "zebrasentinel";
    const dir = mkdtempSync(join(tmpdir(), "ignis-mail-"));
    const file = join(dir, "mail.jsonl");
    const child = Bun.spawn(
      [process.execPath, "--no-env-file", "--no-install", "src/gateway/main.ts"],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        env: {
          PATH: process.env.PATH ?? "",
          IGNIS_ENV: "dev",
          HOST: "127.0.0.1",
          PORT: "0",
          DATABASE_URL: urlFor(database, login),
          REDIS_URL: redisUrl as string,
          SESSION_SIGNING_KEY: KEY,
          IGNIS_DEV_MAIL_FILE: file,
          IGNIS_SIGN_IN_URL: URL_OF_WEB_APP,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    try {
      const errors = new Response(child.stderr).text();
      const reader = child.stdout.getReader();
      let output = "";
      const readUntil = async (found: () => boolean) => {
        while (!found()) {
          const { done, value } = await reader.read();
          if (done) return;
          output += new TextDecoder().decode(value);
        }
      };
      await readUntil(() => /"listening".*\n/.test(output));
      const base = `http://127.0.0.1:${/"port":(\d+)/.exec(output)?.[1]}`;
      const post = (path: string, body: string, auth?: string) =>
        fetch(`${base}${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            // Its own count in the shared Valkey.
            "x-forwarded-for": suffix,
            ...(auth ? { authorization: `Bearer ${auth}` } : {}),
          },
          body,
        });
      const pat = await add(`pat${suffix}`);
      expect((await post("/v1/auth/magic-link", `{"email":"${SENTINEL}`)).status).toBe(400);
      const asked = await post("/v1/auth/magic-link", JSON.stringify({ email: pat.email }));
      expect(asked.status).toBe(202);
      let sent: Email | undefined;
      await eventually(() => {
        sent = JSON.parse(readFileSync(file, "utf8")) as Email;
      });
      const code = codeIn(sent as Email);
      const signed = await post("/v1/auth/magic-link/exchange", JSON.stringify({ token: code }));
      const { token } = (await signed.json()) as { token: string };

      const created = (await (await post("/v1/sessions", "", token)).json()) as {
        stream_url: string;
      };
      const client = await Client.open(created.stream_url, token);
      await client.start();
      client.send(SENTINEL);
      await client.next("error");
      // Frames whose packet is not Opus: the decoder library prints on its own.
      client.socket.send(frame(0x01, SENTINEL));
      client.socket.send(Buffer.from([1, 0, 0, 0, 2, 0xff, 0xff, 0xff]));
      await client.settled();
      client.socket.send(Buffer.from(SENTINEL.repeat(2000)));
      expect(await client.closed).toBe(1009);

      child.kill("SIGTERM");
      await readUntil(() => false);
      expect(await child.exited).toBe(0);
      const all = output + (await errors);
      expect(all).toContain('"stopped"');
      expect(all).toContain('"bad_packet"');
      expect(all).not.toContain("libopus");
      for (const secret of [SENTINEL, code, token, pat.email, URL_OF_WEB_APP])
        expect(all).not.toContain(secret);
    } finally {
      child.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
