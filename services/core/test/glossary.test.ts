// The glossary and the integrations (F13, D-037, D-039, D-043): the CSV reader and the Nango
// adapter on their own; the routes against a real Postgres. Same setup as identity.test.ts. The
// database tests are skipped without DATABASE_URL, except in CI. No call leaves this machine.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";
import {
  type IntegrationsList,
  type Term,
  type TermsImportResult,
  type TermsPage,
  validateErrorBody,
  validateIntegrationRedirect,
  validateIntegrationsList,
  validateTerm,
  validateTermsImportResult,
  validateTermsPage,
} from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { MAX_CSV_BYTES, MAX_CSV_ROWS } from "../src/gateway/terms.ts";
import { parseCsv } from "../src/integrations/csv.ts";
import { FakeIntegrations } from "../src/integrations/fake.ts";
import { createIntegrations } from "../src/integrations/index.ts";
import { Nango } from "../src/integrations/nango.ts";
import { cleanMessage, proposeSlackTerms } from "../src/integrations/slack-terms.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { parseTerms } from "../src/models/tasks.ts";
import type { ExtractedTerm } from "../src/models/types.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import { eventually, KEY, startGateway } from "./helpers.ts";

const WEBHOOK_KEY = "test-only-webhook-key";
const sign = (body: string, key = WEBHOOK_KEY) =>
  createHmac("sha256", key).update(body).digest("hex");

describe("the CSV reader", () => {
  it("reads quotes, commas, newlines in quotes, CRLF and a byte-order mark", () => {
    const rows = parseCsv('﻿a,"b, c","say ""hi""",\r\n\r\n"two\nlines",x\nlast,"open');
    expect(rows).toEqual([
      { line: 1, fields: ["a", "b, c", 'say "hi"', ""] },
      { line: 3, fields: ["two\nlines", "x"] },
      { line: 5, fields: null },
    ]);
    expect(parseCsv('a"b,c\n"a"b,c\n')).toEqual([
      { line: 1, fields: null },
      { line: 2, fields: null },
    ]);
  });
});

describe("the integration service", () => {
  const tags = { integration_id: newUuid(), company_id: newUuid(), user_id: newUuid() };
  const auth = (change: object = {}) =>
    JSON.stringify({
      type: "auth",
      operation: "creation",
      success: true,
      connectionId: "conn-1",
      tags,
      ...change,
    });
  const bytes = (body: string) => new TextEncoder().encode(body);
  const port = new FakeIntegrations(WEBHOOK_KEY);
  const hook = (body: string, signature: string | null = sign(body)) =>
    port.webhook(bytes(body), signature);

  it("takes only a webhook signed with its key over the very bytes sent", () => {
    const body = auth();
    expect(hook(body)).toEqual({ ...tags, external_id: "conn-1", status: "connected" });
    expect(hook(body, null)).toBeNull();
    expect(hook(body, "")).toBeNull();
    expect(hook(body, "abcd")).toBeNull();
    expect(hook(body, sign(body, "another-key"))).toBeNull();
    expect(hook(`${body} `, sign(body))).toBeNull();
    expect(new FakeIntegrations(null).webhook(bytes(body), sign(body))).toBeNull();
  });

  it("reads what happened to a connection", () => {
    expect(hook(auth({ success: false }))).toMatchObject({ status: "error", external_id: null });
    expect(hook(auth({ operation: "refresh", success: false }))).toMatchObject({
      status: "error",
    });
    for (const nothing of [
      auth({ operation: "refresh" }),
      auth({ operation: "deletion" }),
      auth({ type: "sync" }),
      auth({ tags: {} }),
      "not json",
      "null",
    ])
      expect(hook(nothing)).toBe("ignored");
  });

  it("is the fake in dev and nothing elsewhere without a key", () => {
    expect(createIntegrations({ IGNIS_ENV: "dev" })).toBeInstanceOf(FakeIntegrations);
    expect(createIntegrations({ IGNIS_ENV: "prod" })).toBeNull();
    expect(createIntegrations({ IGNIS_ENV: "prod", NANGO_SECRET_KEY: "k" })).toBeInstanceOf(Nango);
  });

  it("calls Nango as its reference says", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let answer: () => Response = () => Response.json({});
    const nango = new Nango({
      secretKey: "secret",
      webhookKey: WEBHOOK_KEY,
      integrations: { google: "g", microsoft: "m", slack: "sl" },
      fetch: async (url, init) => {
        calls.push({ url, init });
        return answer();
      },
    });
    const last = () => {
      const { url, init } = calls.at(-1) as (typeof calls)[number];
      return { url, method: init.method ?? "GET", headers: new Headers(init.headers), init };
    };

    answer = () =>
      Response.json({ data: { token: "t", connect_link: "https://connect.nango.dev/x" } });
    const request = { ...tags, provider: "slack" as const };
    expect(await nango.connect(request)).toBe("https://connect.nango.dev/x");
    expect(last().url).toBe("https://api.nango.dev/connect/sessions");
    expect(last().method).toBe("POST");
    expect(last().headers.get("authorization")).toBe("Bearer secret");
    expect(JSON.parse(last().init.body as string)).toEqual({
      tags,
      allowed_integrations: ["sl"],
    });
    answer = () => Response.json({ data: { token: "t" } });
    await expect(nango.connect(request)).rejects.toMatchObject({ code: "no_connect_link" });

    answer = () => new Response("gone", { status: 404 });
    await nango.remove("a b", "google");
    expect(last().url).toBe("https://api.nango.dev/connections/a%20b?provider_config_key=g");
    expect(last().method).toBe("DELETE");
    answer = () => new Response("secret text", { status: 500 });
    await expect(nango.remove("c", "google")).rejects.toMatchObject({ code: "http_500" });

    answer = () => Response.json({ metadata: { channels: ["C0123456", "../x", 5, "C0123456"] } });
    expect(await nango.slackChannels("c")).toEqual(["C0123456"]);

    answer = () =>
      Response.json({
        ok: true,
        messages: [
          { type: "message", text: "hello" },
          { type: "message", subtype: "channel_join", text: "joined" },
          { type: "message", bot_id: "B1", text: "bot" },
        ],
      });
    expect(await nango.slackMessages("c", "C0123456")).toEqual(["hello"]);
    expect(last().url).toBe(
      "https://api.nango.dev/proxy/conversations.history?channel=C0123456&limit=200",
    );
    expect(last().headers.get("connection-id")).toBe("c");
    expect(last().headers.get("provider-config-key")).toBe("sl");
    answer = () => Response.json({ ok: false, error: "not_in_channel" });
    await expect(nango.slackMessages("c", "C0123456")).rejects.toMatchObject({
      code: "slack_refused",
    });
  });

  it("sends no mention, link or address to the model, and reads only whole terms back", () => {
    const written = "<@U1> see <https://x.test|this> or mail a@b.test  https://y.test ok";
    expect(cleanMessage(written)).toBe("see or mail ok");
    const term = { surface: "QBR", language: "en", kind: "acronym", meaning: "m" };
    const answer = { terms: [{ ...term, meaning_language: "en", plain: null }, term] };
    expect(parseTerms(JSON.stringify(answer))?.value).toHaveLength(1);
    expect(parseTerms('{"terms":1}')).toBeNull();
  });
});

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_gl_${suffix}`;
const login = `ignis_test_gl_app_${suffix}`;
const PASSWORD = "ignis_test_only";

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

const MESSAGE = "We close the QBR for Globex before the Falcon launch on Friday";
const SECOND = "Ana is out sick, the Falcon deploy waits for her until next week sometime";

const extracted = (surface: string, change: Partial<ExtractedTerm> = {}): ExtractedTerm => ({
  surface,
  language: "en",
  kind: "jargon",
  meaning: "a thing of ours",
  meaning_language: "en",
  plain: null,
  ...change,
});

describe.skipIf(!enabled)("glossary and integrations", () => {
  let storage: Storage;
  let acme: Scope; // Enterprise
  let globex: Scope; // Team
  const port = new FakeIntegrations(WEBHOOK_KEY);
  const model = new ScriptedModel([
    {
      text: MESSAGE,
      terms: [
        extracted("QBR", { kind: "acronym", meaning: "quarterly business review" }),
        extracted("Globex", { kind: "client" }),
        extracted("Unicorn"), // not in any message
        extracted("Falcon", { meaning: MESSAGE }), // a copy of a message
      ],
    },
    { text: SECOND, terms: [extracted("deploy", { kind: "used_as_is" })] },
  ]);
  let gateway: Awaited<ReturnType<typeof startGateway>>;

  const tokenFor = (scope: Scope) =>
    signToken({ ...scope, role: "member" }, KEY, "sa-east-1", "dev");

  async function call<T = unknown>(
    method: string,
    path: string,
    who: Scope | null,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const raw = typeof body === "string" || body instanceof Uint8Array;
    const response = await fetch(`${gateway.base}${path}`, {
      method,
      headers: {
        ...(who ? { authorization: `Bearer ${tokenFor(who)}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: raw ? (body as string) : JSON.stringify(body) }),
    });
    const text = await response.text();
    const json = response.headers.get("content-type")?.startsWith("application/json");
    return { status: response.status, body: (json ? JSON.parse(text) : text) as T };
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

  async function member(of: Scope, name: string, domain = "acme.test"): Promise<Scope> {
    const added = await storage.forCompany(of).addMember({
      email: `${name}@${domain}`,
      display_name: name,
      role: "member",
      native_language: "pt-BR",
      learning_language: "en",
    });
    return { company_id: of.company_id, user_id: added.user_id };
  }

  const newTerm = (surface: string) => ({
    surface,
    language: "en",
    kind: "product",
    meaning: "o produto",
    meaning_language: "pt-BR",
  });
  const csv = <T = TermsImportResult>(who: Scope, body: string | Uint8Array) =>
    call<T>("POST", "/v1/company/terms/import", who, body, {
      "content-type": "text/csv; charset=utf-8",
    });
  const terms = async (who: Scope, status = "") => {
    const path = `/v1/company/terms${status && `?status=${status}`}`;
    return (await call<TermsPage>("GET", path, who)).body.items;
  };
  const list = async (who: Scope, path = "/v1/integrations") => {
    const reply = await call<IntegrationsList>("GET", path, who);
    expect(reply.status).toBe(200);
    expect(validateIntegrationsList(reply.body)).toBe(true);
    return reply.body.items;
  };
  const webhook = (body: string, signature: string | null = sign(body)) =>
    call("POST", "/v1/integrations/webhook", null, body, {
      ...(signature === null ? {} : { "x-nango-hmac-sha256": signature }),
    });
  /** What the service sends once the person granted access to the last connection asked for. */
  const granted = (connectionId: string, change: object = {}) => {
    const { provider: _, ...tags } = port.connects.at(-1) as (typeof port.connects)[number];
    return JSON.stringify({
      type: "auth",
      operation: "creation",
      success: true,
      connectionId,
      tags,
      ...change,
    });
  };

  beforeAll(async () => {
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      urlFor(database),
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30 });
    acme = await company("acme", "enterprise");
    globex = await company("globex", "team");
    gateway = await startGateway("dev", undefined, {
      people: storagePeople(storage, "sa-east-1"),
      slow: {
        storage,
        queue: { publish: async () => {}, subscribe: async () => {}, close: async () => {} },
      },
      integrations: { port, model },
    });
  }, 30_000);

  afterAll(async () => {
    await gateway?.close();
    await storage?.close();
    await query(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
  });

  it("refuses a member every admin route", async () => {
    const ana = await member(acme, "ana");
    const id = newUuid();
    for (const [method, path] of [
      ["GET", "/v1/company/terms"],
      ["POST", "/v1/company/terms"],
      ["POST", `/v1/company/terms/${id}/approve`],
      ["POST", `/v1/company/terms/${id}/reject`],
      ["GET", "/v1/integrations"],
      ["POST", "/v1/integrations/slack/connect"],
      ["DELETE", "/v1/integrations/slack"],
    ] as const) {
      const reply = await call(method, path, ana);
      expect([path, reply.status]).toEqual([path, 403]);
      expect(validateErrorBody(reply.body)).toBe(true);
      expect((await call(method, path, null)).status).toBe(401);
    }
    expect((await csv(ana, "X,en,product,y,en,")).status).toBe(403);
    expect(await terms(acme)).toEqual([]);
    expect(port.connects).toEqual([]);
  });

  it("keeps an admin's terms approved, and one company's terms from another", async () => {
    const made = await call<Term>("POST", "/v1/company/terms", acme, newTerm("  Falcon  "));
    expect(made.status).toBe(201);
    expect(validateTerm(made.body)).toBe(true);
    expect(made.body).toMatchObject({ surface: "Falcon", status: "approved", plain: null });
    const again = await call("POST", "/v1/company/terms", acme, newTerm("falcon"));
    expect(again.status).toBe(409);
    expect(validateErrorBody(again.body)).toBe(true);
    for (const bad of [newTerm(" "), { ...newTerm("a"), kind: "other" }, {}])
      expect((await call("POST", "/v1/company/terms", acme, bad)).status).toBe(422);

    const { term_id } = made.body;
    for (const act of ["approve", "reject"])
      expect((await call("POST", `/v1/company/terms/${term_id}/${act}`, globex)).status).toBe(404);
    expect((await call("POST", "/v1/company/terms/nope/approve", acme)).status).toBe(404);
    expect(await terms(globex)).toEqual([]);

    const rejected = await call<Term>("POST", `/v1/company/terms/${term_id}/reject`, acme);
    expect(rejected.body.status).toBe("rejected");
    expect(await terms(acme, "approved")).toEqual([]);
    expect((await terms(acme, "rejected")).map((t) => t.surface)).toEqual(["Falcon"]);
    const approved = await call<Term>("POST", `/v1/company/terms/${term_id}/approve`, acme);
    expect(approved.body.status).toBe("approved");
    expect(validateTermsPage((await call("GET", "/v1/company/terms", acme)).body)).toBe(true);
    expect((await call("GET", "/v1/company/terms?status=new", acme)).status).toBe(400);
    expect((await call("GET", "/v1/company/terms?cursor=x", acme)).status).toBe(400);
  });

  it("imports a CSV row by row and says which were skipped", async () => {
    const file = [
      "﻿surface,language,kind,meaning,meaning_language,plain",
      'OKR,en,acronym,"objectives, and key results",en,goals',
      "bater o martelo,pt-BR,idiom,to decide,en",
      "okr,en,acronym,again,en,",
      "X,fr,acronym,a,en,",
      "Y,en,acronym",
      'Z,en,acronym,"open,en,',
    ].join("\r\n");
    const reply = await csv(globex, file);
    expect(reply.status).toBe(200);
    expect(validateTermsImportResult(reply.body)).toBe(true);
    expect(reply.body).toEqual({
      imported: 2,
      skipped: [
        { line: 4, reason: "exists" },
        { line: 5, reason: "invalid" },
        { line: 6, reason: "columns" },
        { line: 7, reason: "bad_quoting" },
      ],
    });
    const kept = await terms(globex);
    expect(kept.map((t) => [t.surface, t.status, t.meaning, t.plain])).toEqual([
      ["OKR", "approved", "objectives, and key results", "goals"],
      ["bater o martelo", "approved", "to decide", null],
    ]);
  });

  it("limits a CSV by size, rows, type and encoding, and imports nothing then", async () => {
    const before = (await terms(globex)).length;
    const rows = Array.from({ length: MAX_CSV_ROWS + 1 }, (_, i) => `t${i},en,jargon,m,en,`);
    const many = await csv(globex, rows.join("\n"));
    expect(many.status).toBe(422);
    expect(validateErrorBody(many.body)).toBe(true);
    expect((await csv(globex, "a".repeat(MAX_CSV_BYTES + 1))).status).toBe(413);
    expect((await csv(globex, new Uint8Array([0xe9, 0x2c]))).status).toBe(400);
    expect((await call("POST", "/v1/company/terms/import", globex, {})).status).toBe(415);
    expect((await terms(globex)).length).toBe(before);
    // Other routes keep their limit.
    const big = { ...newTerm("big"), meaning: "m".repeat(17_000) };
    expect((await call("POST", "/v1/company/terms", globex, big)).status).toBe(413);
  });

  it("gives shared calendars to Enterprise only and each person their own", async () => {
    const refusedPlan = await call("POST", "/v1/integrations/google/connect", globex);
    expect(refusedPlan.status).toBe(403);
    expect(validateErrorBody(refusedPlan.body)).toBe(true);
    for (const [provider, who] of [
      ["google", acme],
      ["slack", globex],
    ] as const) {
      const reply = await call("POST", `/v1/integrations/${provider}/connect`, who);
      expect(reply.status).toBe(200);
      expect(validateIntegrationRedirect(reply.body)).toBe(true);
    }
    expect((await call("POST", "/v1/integrations/zoom/connect", acme)).status).toBe(404);
    expect((await call("POST", "/v1/me/integrations/slack/connect", acme)).status).toBe(404);

    const bia = await member(globex, "bia", "globex.test");
    const caio = await member(globex, "caio", "globex.test");
    expect((await call("POST", "/v1/me/integrations/microsoft/connect", bia)).status).toBe(200);
    expect(port.connects.at(-1)).toMatchObject({ user_id: bia.user_id, provider: "microsoft" });
    expect((await webhook(granted("conn-bia"))).status).toBe(204);
    expect(await list(bia, "/v1/me/integrations")).toEqual([
      { provider: "microsoft", status: "connected" },
    ]);
    // Nobody else's, not an admin's either.
    expect(await list(caio, "/v1/me/integrations")).toEqual([]);
    expect(await list(globex)).toEqual([{ provider: "slack", status: "pending" }]);
    expect((await call("DELETE", "/v1/me/integrations/microsoft", caio)).status).toBe(404);
    expect((await call("DELETE", "/v1/integrations/microsoft", globex)).status).toBe(404);
    expect(await list(acme)).toEqual([{ provider: "google", status: "pending" }]);

    // If the service cannot revoke it, it stays.
    port.down = true;
    expect((await call("DELETE", "/v1/me/integrations/microsoft", bia)).status).toBe(502);
    port.down = false;
    expect(await list(bia, "/v1/me/integrations")).toHaveLength(1);
    expect((await call("DELETE", "/v1/me/integrations/microsoft", bia)).status).toBe(204);
    expect(port.removed.at(-1)).toEqual({ external_id: "conn-bia", provider: "microsoft" });
    expect(await list(bia, "/v1/me/integrations")).toEqual([]);
  });

  it("changes nothing for a webhook that is not signed", async () => {
    await call("POST", "/v1/integrations/google/connect", acme);
    const body = granted("forged");
    for (const signature of [null, "00".repeat(32), sign(body, "not-the-key")]) {
      const reply = await webhook(body, signature);
      expect(reply.status).toBe(401);
      expect(validateErrorBody(reply.body)).toBe(true);
    }
    expect((await webhook(`${body}\n`, sign(body))).status).toBe(401);
    expect(await list(acme)).toEqual([{ provider: "google", status: "pending" }]);

    expect((await webhook(body)).status).toBe(204);
    expect(await list(acme)).toEqual([{ provider: "google", status: "connected" }]);
    // Connecting again revokes the grant before.
    await call("POST", "/v1/integrations/google/connect", acme);
    expect(port.removed.at(-1)).toEqual({ external_id: "forged", provider: "google" });
    expect((await webhook(granted("x", { success: false }))).status).toBe(204);
    expect(await list(acme)).toEqual([{ provider: "google", status: "error" }]);
    const unknown = { integration_id: newUuid(), company_id: newUuid(), user_id: newUuid() };
    expect((await webhook(granted("y", { tags: unknown }))).status).toBe(204);
  });

  it("finds nothing on a new connection, until channels are set and the script runs", async () => {
    const initech = await company("initech", "enterprise");
    await call("POST", "/v1/integrations/slack/connect", initech);
    const calls = model.calls.length;
    await webhook(granted("slack-initech"));
    await gateway.integrationsSettled();
    expect(model.calls.length).toBe(calls);
    expect(gateway.logs.join("")).toContain('"code":"no_channels"');

    port.metadata.set("slack-initech", { channels: ["C0000004"] });
    port.messages.set("C0000004", [SECOND]);
    const repo = storage.forCompany(initech);
    const result = await proposeSlackTerms({ repo, port, model, log: () => {} });
    expect(result).toEqual({ proposed: 1, known: 0 });
    expect((await terms(initech, "proposed")).map((t) => t.surface)).toEqual(["deploy"]);
  });

  it("proposes terms from the chosen channels, for Enterprise, keeping no message", async () => {
    port.metadata.set("slack-acme", { channels: ["C0000001", "C0000002", "C0000009"] });
    port.messages.set("C0000001", [`<@U7ABC> ${MESSAGE}`]);
    port.messages.set("C0000002", [SECOND]);
    port.messages.set("C0000003", ["a channel nobody chose"]);
    const before = model.calls.length;
    await call("POST", "/v1/integrations/slack/connect", acme);
    expect((await webhook(granted("slack-acme"))).status).toBe(204);
    await gateway.integrationsSettled();

    const proposed = await terms(acme, "proposed");
    expect(proposed.map((t) => t.surface).sort()).toEqual(["Globex", "QBR", "deploy"]);
    const read = model.calls
      .slice(before)
      .flatMap((c) => (c.task === "terms" ? c.request.messages : []));
    expect(read).toEqual([MESSAGE, SECOND]);

    const stored = await query(
      urlFor(database),
      `SELECT row_to_json(t)::text AS row FROM terms t
        UNION ALL SELECT row_to_json(s)::text FROM term_senses s`,
    );
    const everything = stored.rows.map((r) => r.row).join("\n");
    for (const said of [MESSAGE, SECOND, "out sick", "U7ABC"]) {
      expect(everything).not.toContain(said);
      expect(gateway.logs.join("")).not.toContain(said);
    }
    expect(await terms(globex, "proposed")).toEqual([]);

    // A rejected term is not proposed again.
    const [first] = proposed;
    await call("POST", `/v1/company/terms/${first?.term_id}/reject`, acme);
    await webhook(granted("slack-acme", { operation: "override" }));
    await gateway.integrationsSettled();
    expect(await terms(acme, "proposed")).toHaveLength(2);
    expect(await terms(acme, "rejected")).toHaveLength(1);
  });

  it("reads no Slack for a company that is not Enterprise", async () => {
    const calls = model.calls.length;
    port.metadata.set("slack-globex", { channels: ["C0000001"] });
    await call("POST", "/v1/integrations/slack/connect", globex);
    await webhook(granted("slack-globex"));
    await gateway.integrationsSettled();
    await eventually(async () =>
      expect(await list(globex)).toEqual([{ provider: "slack", status: "connected" }]),
    );
    expect(model.calls.length).toBe(calls);
    expect(gateway.logs.join("")).toContain('"code":"not_enterprise"');
    expect(await terms(globex, "proposed")).toEqual([]);
  });
});
