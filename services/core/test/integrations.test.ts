// CSV reader and Nango integration adapter unit tests (F13, D-037, D-039, D-043).
import { describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";
import { parseCsv } from "../src/integrations/csv.ts";
import { FakeIntegrations } from "../src/integrations/fake.ts";
import { createIntegrations } from "../src/integrations/index.ts";
import { Nango } from "../src/integrations/nango.ts";
import { cleanMessage } from "../src/integrations/slack-terms.ts";
import { parseTerms } from "../src/models/tasks.ts";
import { newUuid } from "../src/storage/index.ts";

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
