// Magic-link sign-in, CORS, rate limits and gateway logging (D-036, D-037, D-043), against a
// real Postgres and Valkey. Skipped without DATABASE_URL and REDIS_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateErrorBody, validateMe } from "@ignis/contracts";
import { valkeyRateLimiter } from "../src/gateway/ratelimit.ts";
import {
  EXCHANGES_PER_IP,
  EXCHANGES_PER_TOKEN,
  LINKS_PER_EMAIL,
  LINKS_PER_IP,
} from "../src/gateway/signin.ts";
import type { Email } from "../src/integrations/email.ts";
import { createLog } from "../src/log.ts";
import { newUuid } from "../src/storage/index.ts";
import { Client, eventually, frame, KEY } from "./helpers.ts";
import {
  codeIn,
  createIdentityHarness,
  type IdentityHarness,
  identityEnabled,
  redisUrl,
  URL_OF_WEB_APP,
} from "./identity-helpers.ts";

describe.skipIf(!identityEnabled)("identity sign-in and rate limits", () => {
  let h: IdentityHarness;

  beforeAll(async () => {
    h = await createIdentityHarness("signin");
  }, 30_000);

  afterAll(async () => {
    await h?.close();
  });

  it("signs in by a link that works once, and tells nothing about unknown addresses", async () => {
    const { gateway, mail, add, exchange } = h;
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
    const { gateway } = h;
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
    const { gateway } = h;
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
    const { gateway, exchange } = h;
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
      `t-${h.suffix}`,
    );
    expect(await limiter.take("k", 2)).toBe(true);
    expect(await limiter.take("k", 2)).toBe(true);
    expect(await limiter.take("k", 2)).toBe(false);
    await limiter.close();
  });

  it("answers 503 without a sender, for any address", async () => {
    const quiet = await h.start(false);
    for (const email of ["boss@acme.test", "nobody@acme.test"])
      expect((await quiet.call("POST", "/v1/auth/magic-link", null, { email })).status).toBe(503);
    await quiet.close();
  });

  // The real entry point and everything it writes, native code included: sign-in, then what a
  // signed-in person can send.
  it("logs no address, link, token or user text from the running gateway", async () => {
    const { suffix, database, login, urlFor, add } = h;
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
