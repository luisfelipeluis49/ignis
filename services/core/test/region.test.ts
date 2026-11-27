// A deployment serves its own region's companies only (D-093, D-099). One database holds a company
// of this region and one of another, as a misplaced company would be. Same setup as sso.test.ts.
// The database part is skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import { validateErrorBody } from "@ignis/contracts";
import pg from "pg";
import { FakeAsr } from "../src/asr/fake.ts";
import { signToken, verifyToken } from "../src/auth.ts";
import { ConfigError, loadGatewayConfig, loadRegion } from "../src/config.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import type { Email } from "../src/integrations/email.ts";
import { FakeIdentity } from "../src/integrations/identity.ts";
import { createLog } from "../src/log.ts";
import { FakeModel } from "../src/models/fake.ts";
import { createPracticeLog } from "../src/practice/log.ts";
import { MemoryPracticeSessions } from "../src/practice/registry.ts";
import { createPracticeServer } from "../src/practice/server.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany, registerRoomUnit, seedDev } from "../src/storage/operator.ts";
import { FakeTts } from "../src/tts/fake.ts";
import type { Publisher } from "../src/workers/queue.ts";
import { KEY, startGateway } from "./helpers.ts";

const HERE = "sa-east-1";
const THERE = "us-east-1";

describe("the deployment's region", () => {
  it("is AWS_REGION, which only dev may leave out", () => {
    expect(loadRegion({}, "dev")).toBe(HERE);
    expect(loadRegion({ AWS_REGION: THERE }, "dev")).toBe(THERE);
    expect(loadRegion({ AWS_REGION: "eu-central-1" }, "prod")).toBe("eu-central-1");
    expect(() => loadRegion({}, "staging")).toThrow(ConfigError);
    expect(() => loadRegion({}, "prod")).toThrow("AWS_REGION");
    expect(() => loadRegion({ AWS_REGION: "Brazil" }, "prod")).toThrow("AWS_REGION");
    const env = {
      IGNIS_ENV: "dev",
      DATABASE_URL: "postgresql://localhost/x",
      REDIS_URL: "redis://localhost",
      SESSION_SIGNING_KEY: KEY,
      AWS_REGION: THERE,
    };
    expect(loadGatewayConfig(env).region).toBe(THERE);
  });

  it("is in each session token, which counts nowhere else even with the same key", () => {
    const who = { company_id: newUuid(), user_id: newUuid(), role: "member" as const };
    const token = signToken(who, KEY, THERE, "dev");
    expect(verifyToken(token, KEY, THERE, "dev")).toEqual(who);
    expect(verifyToken(token, KEY, HERE, "dev")).toBeNull();
    // A token of before, with no region.
    const claims = { ...who, exp: Math.floor(Date.now() / 1000) + 60 };
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const mac = createHmac("sha256", KEY).update(body).digest("base64url");
    expect(verifyToken(`${body}.${mac}`, KEY, HERE, "dev")).toBeNull();
  });

  it("is in each session token too: another environment's counts nowhere", () => {
    const who = { company_id: newUuid(), user_id: newUuid(), role: "member" as const };
    const token = signToken(who, KEY, HERE, "staging");
    expect(verifyToken(token, KEY, HERE, "staging")).toEqual(who);
    for (const env of ["dev", "prod"] as const)
      expect(verifyToken(token, KEY, HERE, env)).toBeNull();
    // A token of before, with no environment.
    const claims = { ...who, region: HERE, exp: Math.floor(Date.now() / 1000) + 60 };
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const mac = createHmac("sha256", KEY).update(body).digest("base64url");
    expect(verifyToken(`${body}.${mac}`, KEY, HERE, "dev")).toBeNull();
  });
});

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_region_${suffix}`;
const login = `ignis_test_region_app_${suffix}`;
const PASSWORD = "ignis_test_only";
const quiet = createLog(() => {});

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

const person = (name: string, domain: string) => ({
  email: `${name}@${domain}`,
  display_name: name,
  native_language: "pt-BR" as const,
  learning_language: "en" as const,
});

const company = (name: string, region: string) =>
  createCompany(urlFor(database), {
    name,
    plan: "enterprise",
    region,
    domains: [`${name}.test`],
    admin: person("boss", `${name}.test`),
  });

describe.skipIf(!enabled)("another region's company", () => {
  let storage: Storage;
  let near: Scope;
  let far: Scope;
  const identity = new FakeIdentity("test-only-webhook-secret");
  const practiceSessions = new MemoryPracticeSessions();
  const mail: Email[] = [];
  const queue: Publisher = {
    publish: async () => {},
    subscribe: async () => {},
    close: async () => {},
  };
  const gateways: Awaited<ReturnType<typeof startGateway>>[] = [];

  /** A gateway of one region, over the same database. */
  const gatewayOf = async (region: string) => {
    const gateway = await startGateway("dev", undefined, {
      region,
      people: storagePeople(storage, region),
      slow: { storage, queue },
      identity,
      practice: { sessions: practiceSessions },
      limiter: memoryRateLimiter(),
      signIn: {
        email: { send: async (message) => void mail.push(message) },
        url: "https://app.ignis.test/sign-in",
        limiter: memoryRateLimiter(),
      },
    });
    gateways.push(gateway);
    const call = async (method: string, path: string, auth: string | null, body?: unknown) => {
      const response = await fetch(`${gateway.base}/v1${path}`, {
        method,
        headers: {
          ...(auth ? { authorization: `Bearer ${auth}` } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          "x-forwarded-for": newUuid(),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return {
        status: response.status,
        body: (text.startsWith("{") ? JSON.parse(text) : {}) as Record<string, string>,
      };
    };
    return { ...gateway, call };
  };

  let here: Awaited<ReturnType<typeof gatewayOf>>;
  let there: Awaited<ReturnType<typeof gatewayOf>>;

  const tokenFor = (scope: Scope, region: string) =>
    signToken({ ...scope, role: "member" }, KEY, region, "dev");

  const upgrade = (base: string, path: string, auth: string) =>
    fetch(`${base}${path}`, {
      headers: {
        authorization: `Bearer ${auth}`,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });

  const tokenRows = async () =>
    (await query(urlFor(database), "SELECT count(*)::int AS n FROM sign_in_tokens")).rows[0]?.n;

  const wrongRegion = { status: 403, body: { code: "wrong_region" } };

  beforeAll(async () => {
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
    near = await company("near", HERE);
    far = await company("far", THERE);
    here = await gatewayOf(HERE);
    there = await gatewayOf(THERE);
  });

  afterAll(async () => {
    for (const gateway of gateways) await gateway.close();
    await storage?.close();
    if (!adminUrl) return;
    await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
  });

  it("is refused on every signed-in route, the stream and practice", async () => {
    const mine = tokenFor(near, HERE);
    expect((await here.call("GET", "/me", mine)).status).toBe(200);
    // A token that names this region, as one signed here before a mistake would.
    const theirs = tokenFor(far, HERE);
    for (const [method, path, body] of [
      ["GET", "/me", undefined],
      ["POST", "/sessions", undefined],
      ["POST", "/me/practice", {}],
      ["POST", "/rooms/abc/join", undefined],
      ["POST", "/devices/room/pair", { room_id: newUuid(), pairing_code: "x" }],
      ["DELETE", "/me/data", { confirm: true }],
    ] as const)
      expect(await here.call(method, path, theirs, body)).toMatchObject(wrongRegion);
    const stream = await upgrade(here.base, `/v1/stream?session=${newUuid()}`, theirs);
    expect(stream.status).toBe(403);
    const refusal = await stream.json();
    expect(validateErrorBody(refusal)).toBe(true);
    expect(refusal).toMatchObject({ code: "wrong_region" });
    // The other region's own token is no token here, and theirs works where they belong.
    expect((await here.call("GET", "/me", tokenFor(far, THERE))).status).toBe(401);
    expect((await there.call("GET", "/me", tokenFor(far, THERE))).status).toBe(200);
  });

  it("is refused by the practice service", async () => {
    const server = createPracticeServer({
      env: "dev",
      signingKey: KEY,
      region: HERE,
      people: storagePeople(storage, HERE),
      sessions: practiceSessions,
      asr: new FakeAsr(),
      model: new FakeModel(),
      tts: new FakeTts(quiet),
      voices: { en: "fake", "pt-BR": "fake" },
      voiceModels: null,
      scene: async () => {
        throw new Error("unused");
      },
      log: quiet,
      practiceLog: createPracticeLog(() => {}),
    });
    const base = `http://127.0.0.1:${server.listen("127.0.0.1", 0)}`;
    try {
      const path = `/v1/practice/stream?session=${newUuid()}`;
      const refused = await upgrade(base, path, tokenFor(far, HERE));
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({ code: "wrong_region" });
      expect((await upgrade(base, path, tokenFor(far, THERE))).status).toBe(401);
    } finally {
      await server.close();
    }
  });

  it("answers an email request as for an unknown address, and keeps and sends nothing", async () => {
    const before = await tokenRows();
    const ask = (email: string) => here.call("POST", "/auth/magic-link", null, { email });
    const unknown = await ask("nobody@elsewhere.test");
    // An active person, and then a deactivated one, whose link would delete data.
    expect(await ask("boss@far.test")).toEqual(unknown);
    const gone = await storage
      .forCompany(far)
      .addMember({ ...person("gone", "far.test"), role: "member" });
    await storage.forCompany(far).updateMember(gone.user_id, { status: "deactivated" });
    expect(await ask("gone@far.test")).toEqual(unknown);
    await Bun.sleep(300);
    expect(mail).toHaveLength(0);
    expect(await tokenRows()).toBe(before);
    expect(await storage.signIn.issueSignIn("boss@far.test", HERE)).toBeNull();
    expect(await storage.signIn.issueSignIn("gone@far.test", HERE)).toBeNull();

    // A link or a data link of their own region is not exchanged here.
    for (const email of ["boss@far.test", "gone@far.test"]) {
      const link = await storage.signIn.issueSignIn(email, THERE);
      const body = { token: link?.token };
      expect(await here.call("POST", "/auth/magic-link/exchange", null, body)).toMatchObject(
        wrongRegion,
      );
    }
  });

  it("does not start single sign-on, nor say that their domain requires it", async () => {
    for (const scope of [near, far]) {
      const organization = `org_${scope.company_id}`;
      await query(
        urlFor(database),
        `INSERT INTO company_sso (company_id, organization_id, required)
         VALUES ('${scope.company_id}', '${organization}', true)`,
      );
      await query(
        urlFor(database),
        `INSERT INTO sso_connections (company_id, connection_id, active, updated_at)
         VALUES ('${scope.company_id}', 'conn_${scope.company_id}', true, now())`,
      );
    }
    const start = (email: string) => here.call("POST", "/auth/sso/start", null, { email });
    expect((await start("boss@near.test")).status).toBe(200);
    expect(await start("boss@far.test")).toEqual(await start("boss@elsewhere.test"));
    const link = (email: string) => here.call("POST", "/auth/magic-link", null, { email });
    expect((await link("boss@near.test")).status).toBe(403);
    expect(await link("boss@far.test")).toEqual(await link("boss@elsewhere.test"));

    // A sign-in started where they belong cannot be finished here.
    const organization = `org_${far.company_id}`;
    await storage.sso.beginFlow(organization, "state-1", "secret-1");
    const code = identity.grant({ organization_id: organization, email: "boss@far.test" } as never);
    const body = { code, state: "state-1", flow_secret: "secret-1" };
    expect(await here.call("POST", "/auth/sso/exchange", null, body)).toMatchObject(wrongRegion);
    await query(urlFor(database), "UPDATE company_sso SET required = false");
  });

  it("refuses a room device's token, session and stream", async () => {
    const rooms = storage.forRooms(far);
    const room = await rooms.create("Sala");
    const unit = await registerRoomUnit(urlFor(database), `IGN-${newUuid()}`);
    expect(await rooms.pair(room.room_id, unit.pairing_code)).toBeTruthy();
    const body = { serial: unit.serial, secret: unit.secret };
    expect(await here.call("POST", "/devices/room/token", null, body)).toMatchObject(wrongRegion);
    const issued = await there.call("POST", "/devices/room/token", null, body);
    expect(issued.status).toBe(200);
    const device = issued.body.device_token as string;
    expect(await here.call("POST", "/sessions", device, {})).toMatchObject(wrongRegion);
    expect((await upgrade(here.base, "/v1/stream?session=x", device)).status).toBe(403);
  });

  it("is not created by the operator, whose region is the deployment's", async () => {
    const operator = fileURLToPath(new URL("../src/storage/operator.ts", import.meta.url));
    const run = (name: string, env: Record<string, string>, ...more: string[]) => {
      const done = Bun.spawnSync({
        cmd: [
          process.execPath,
          "--no-env-file",
          operator,
          ...["--name", name, "--plan", "team", "--domain", `${name}.test`],
          ...["--email", `a@${name}.test`, "--admin-name", "A", ...more],
        ],
        env: { DATABASE_URL: urlFor(database), ...env },
      });
      return { code: done.exitCode, err: done.stderr.toString(), out: done.stdout.toString() };
    };
    const refused = run("opone", { AWS_REGION: THERE }, "--region", HERE);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("wrong_region");
    // Outside dev there is no region to assume.
    expect(run("optwo", {}).code).toBe(1);
    const made = run("opthree", { AWS_REGION: THERE });
    expect(made.code).toBe(0);
    const { company_id } = JSON.parse(made.out);
    expect(run("opfour", { IGNIS_ENV: "dev" }).code).toBe(0);
    const found = await query(
      urlFor(database),
      "SELECT name, region FROM companies WHERE name LIKE 'op%' ORDER BY name",
    );
    expect(found.rows).toEqual([
      { name: "opfour", region: HERE },
      { name: "opthree", region: THERE },
    ]);
    expect(company_id).toBeTruthy();
  });

  it("seeds the development company in the deployment's region", async () => {
    const region = async () =>
      (await query(urlFor(database), "SELECT region FROM companies WHERE name = 'Development'"))
        .rows[0]?.region;
    await seedDev(urlFor(database), THERE);
    expect(await region()).toBe(THERE);
    await seedDev(urlFor(database));
    expect(await region()).toBe(HERE);
  });
});
