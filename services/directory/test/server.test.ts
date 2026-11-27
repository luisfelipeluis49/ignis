import { afterEach, describe, expect, test } from "bun:test";
import { validateDirectoryEntry, validateErrorBody } from "@ignis/contracts";
import { ConfigError, readConfig } from "../src/config.ts";
import { parseEntries } from "../src/entries.ts";
import { createLimiter, WINDOW_MS } from "../src/limit.ts";
import { clientAddress, type Options, serve } from "../src/server.ts";

const directory = parseEntries(
  JSON.stringify([
    { domain: "acme.example", region: "sa-east-1", api_url: "https://api.br.example.test" },
    { domain: "bücher.example", region: "us-east-1", api_url: "https://api.us.example.test" },
  ]),
);

const servers: ReturnType<typeof serve>[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)));
});

function start(options: Partial<Options> = {}) {
  const server = serve({
    directory,
    origins: new Set(["https://app.br.example.test"]),
    proxyHops: 0,
    rateLimit: 1000,
    ...options,
    port: 0,
    hostname: "127.0.0.1",
  });
  servers.push(server);
  return (path: string, init?: RequestInit) =>
    fetch(`http://127.0.0.1:${server.port}${path}`, init);
}

const lookup = (domain: string) => `/v1/directory?domain=${encodeURIComponent(domain)}`;

describe("GET /v1/directory", () => {
  test("answers a listed domain with region and api_url only", async () => {
    const get = start();
    const response = await get(lookup("ACME.example"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(validateDirectoryEntry(body)).toBe(true);
    expect(body).toEqual({ region: "sa-east-1", api_url: "https://api.br.example.test" });
    expect((await get(lookup("bücher.example"))).status).toBe(200);
    expect((await get(lookup("xn--bcher-kva.example"))).status).toBe(200);
  });

  test("404 domain_unknown for anything else, subdomains included", async () => {
    const get = start();
    for (const domain of ["other.example", "mail.acme.example", "gmail.com"]) {
      const response = await get(lookup(domain));
      expect(response.status).toBe(404);
      const body = await response.json();
      expect(validateErrorBody(body)).toBe(true);
      expect(body).toMatchObject({ code: "domain_unknown" });
    }
  });

  test("refuses an address or a missing or repeated domain, without echoing it", async () => {
    const get = start();
    for (const path of [
      lookup("ana@acme.example"),
      "/v1/directory",
      "/v1/directory?domain=",
      "/v1/directory?domain=acme.example&domain=other.example",
    ]) {
      const response = await get(path);
      expect(response.status).toBe(400);
      expect(await response.text()).not.toContain("acme");
    }
  });

  test("has no listing and no other route or method", async () => {
    const get = start();
    for (const path of ["/", "/v1", "/v1/directory/", "/v1/entries"])
      expect((await get(path)).status).toBe(404);
    expect((await get(lookup("acme.example"), { method: "POST" })).status).toBe(404);
  });

  test("health answers 200", async () => {
    expect((await start()("/v1/health")).status).toBe(200);
  });
});

describe("CORS", () => {
  test("only a configured origin may read, errors included", async () => {
    const get = start();
    const allowed = { origin: "https://app.br.example.test" };
    for (const domain of ["acme.example", "other.example"]) {
      const response = await get(lookup(domain), { headers: allowed });
      expect(response.headers.get("access-control-allow-origin")).toBe(allowed.origin);
      expect(response.headers.get("vary")).toBe("origin");
      expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    }
    const preflight = await get(lookup("acme.example"), { method: "OPTIONS", headers: allowed });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-methods")).toBe("GET");
    for (const origin of ["https://evil.example", "http://app.br.example.test"]) {
      const response = await get(lookup("acme.example"), { headers: { origin } });
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }
  });
});

describe("rate limit", () => {
  test("429 over the limit, allowed in the next window; health is not counted", async () => {
    let now = 0;
    const get = start({ rateLimit: 2, now: () => now });
    const status = async () => (await get(lookup("acme.example"))).status;
    expect([await status(), await status(), await status()]).toEqual([200, 200, 429]);
    expect((await get("/v1/health")).status).toBe(200);
    now += WINDOW_MS;
    expect(await status()).toBe(200);
  });

  test("behind a load balancer, counts the address it appended, not what a client wrote", async () => {
    const get = start({ rateLimit: 1, proxyHops: 1 });
    const status = async (forwarded: string) =>
      (await get(lookup("acme.example"), { headers: { "x-forwarded-for": forwarded } })).status;
    expect(await status("198.51.100.1, 203.0.113.7")).toBe(200);
    expect(await status("198.51.100.2, 203.0.113.7")).toBe(429);
    expect(await status("198.51.100.1, 203.0.113.8")).toBe(200);
  });

  test("without a trusted proxy the header changes nothing", async () => {
    const get = start({ rateLimit: 1 });
    const status = async (forwarded: string) =>
      (await get(lookup("acme.example"), { headers: { "x-forwarded-for": forwarded } })).status;
    expect([await status("203.0.113.7"), await status("203.0.113.8")]).toEqual([200, 429]);
  });

  test("clientAddress falls back to the peer", () => {
    expect(clientAddress(null, "10.0.0.1", 1)).toBe("10.0.0.1");
    expect(clientAddress("junk", "10.0.0.1", 1)).toBe("10.0.0.1");
    expect(clientAddress("203.0.113.7", "10.0.0.1", 2)).toBe("10.0.0.1");
    expect(clientAddress("203.0.113.7, 10.0.0.2", "10.0.0.1", 2)).toBe("203.0.113.7");
  });

  test("the number of addresses kept is bounded", () => {
    const allow = createLimiter(1, () => 0, 2);
    expect([allow("a"), allow("b"), allow("c")]).toEqual([true, true, true]);
    expect(allow("c")).toBe(false);
    // The oldest was forgotten to make room.
    expect(allow("a")).toBe(true);
  });
});

describe("configuration", () => {
  const env = { IGNIS_DIRECTORY_FILE: "/tmp/d.json" };

  test("defaults: no origin, no trusted proxy", () => {
    const config = readConfig(env);
    expect(config.port).toBe(8080);
    expect(config.origins.size).toBe(0);
    expect(config.proxyHops).toBe(0);
    expect(config.rateLimit).toBe(100);
  });

  test("refuses a missing file and bad values", () => {
    expect(() => readConfig({})).toThrow(ConfigError);
    for (const bad of [
      { PORT: "x" },
      { IGNIS_DIRECTORY_ORIGINS: "*" },
      { IGNIS_DIRECTORY_ORIGINS: "https://app.example.test/" },
      { IGNIS_DIRECTORY_ORIGINS: "http://app.example.test" },
      { IGNIS_DIRECTORY_ORIGINS: "http://localhost:5173" },
      { IGNIS_DIRECTORY_ORIGINS: "https://app.example.test:443" },
      { IGNIS_DIRECTORY_PROXY_HOPS: "-1" },
      { IGNIS_DIRECTORY_RATE_LIMIT: "0" },
    ])
      expect(() => readConfig({ ...env, ...bad })).toThrow(ConfigError);
  });
});
