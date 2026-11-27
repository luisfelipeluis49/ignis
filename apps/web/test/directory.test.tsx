// The region directory before sign-in (D-095).
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { createApi } from "../src/api.ts";
import {
  allowedApiUrl,
  connectSources,
  createServerFinder,
  directoryConfig,
  domainOf,
} from "../src/directory.ts";
import { createSessionStore } from "../src/session.ts";

const BUILTIN = "https://api.br.ignis.test";
const OTHER = "https://api.us.ignis.test";
const DIRECTORY = "https://directory.ignis.test";
const config = directoryConfig(DIRECTORY, "ignis.test");

interface Asked {
  url: string;
  init: RequestInit;
}

function fake(directory: () => Response) {
  const asked: Asked[] = [];
  const send = (async (url: string, init: RequestInit) => {
    asked.push({ url, init });
    if (url.startsWith(DIRECTORY)) return directory();
    if (url.endsWith("/auth/magic-link")) return new Response(null, { status: 204 });
    if (url.endsWith("/auth/magic-link/exchange")) {
      return Response.json({ token: "body.mac", expires_at: "2099-01-01T00:00:00.000Z" });
    }
    return Response.json({ session_id: "s", stream_url: "wss://evil.example.com/v1/stream" });
  }) as typeof fetch;
  return { asked, send };
}
const entry = (api_url: string) => () => Response.json({ region: "us-east-1", api_url });
const headers = (request: Asked | undefined) =>
  (request?.init.headers ?? {}) as Record<string, string>;

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("the directory's answer", () => {
  it("is taken only for https hosts under a suffix", () => {
    const suffixes = directoryConfig(DIRECTORY, " .Ignis.Test, other.example ")?.suffixes ?? [];
    expect(allowedApiUrl("https://API.Ignis.test/", suffixes)).toBe("https://api.ignis.test");
    expect(allowedApiUrl("https://ignis.test", suffixes)).toBe("https://ignis.test");
    for (const answer of [
      "http://api.ignis.test",
      "wss://api.ignis.test",
      "https://evilignis.test",
      "https://api.ignis.test.evil.example.com",
      "https://evil.com/api.ignis.test",
      "https://evil.com#.ignis.test",
      "https://evil.com?.ignis.test",
      "https://api.ignis.test@evil.com",
      "https://evil.com@api.ignis.test",
      "https://evil.com\\@api.ignis.test",
      "https://api.ignis.test:8443",
      "https://api.ignis.test.",
      "https://api.ignis.test/v1",
      "https://api%2eignis.test",
      "https://127.0.0.1",
      "https://[::1]",
      " https://api.ignis.test",
      null,
    ]) {
      expect(allowedApiUrl(answer, suffixes), String(answer)).toBeNull();
    }
  });

  it("needs a suffix list and an https address", () => {
    for (const suffixes of ["", " , ", "test", "*", "10.0.0.1"]) {
      expect(directoryConfig(DIRECTORY, suffixes)).toBeNull();
    }
    expect(directoryConfig("http://directory.ignis.test", "ignis.test")).toBeNull();
    expect(directoryConfig(undefined, "ignis.test")).toBeNull();
  });

  it("is asked with the domain alone, and nothing of the person", async () => {
    expect(domainOf(' "a@b"@acme.com ')).toBe("acme.com");
    const { asked, send } = fake(entry(OTHER));
    expect(await createServerFinder(BUILTIN, config, send)("ana@acme.com")).toBe(OTHER);
    expect(asked.map((a) => a.url)).toEqual([`${DIRECTORY}/v1/directory?domain=acme.com`]);
    expect(asked[0]?.init).toMatchObject({ credentials: "omit", redirect: "error" });
    expect(asked[0]?.init.headers).toBeUndefined();
  });

  it("falls back to the built-in server", async () => {
    for (const reply of [
      () => Response.json({ code: "domain_unknown" }, { status: 404 }),
      () => new Response(null, { status: 429 }),
      () => new Response("not json"),
      entry("https://evil.example.com"),
      () => {
        throw new TypeError("offline");
      },
    ]) {
      const { send } = fake(reply);
      expect(await createServerFinder(BUILTIN, config, send)("ana@acme.com")).toBe(BUILTIN);
    }
    const { asked, send } = fake(entry(OTHER));
    expect(await createServerFinder(BUILTIN, null, send)("ana@acme.com")).toBe(BUILTIN);
    expect(await createServerFinder(BUILTIN, config, send)("not-an-address")).toBe(BUILTIN);
    expect(asked).toEqual([]);
  });
});

describe("tokens", () => {
  const api = (send: typeof fetch) => {
    const session = createSessionStore(BUILTIN);
    session.save({ token: "body.mac", expires_at: "2099-01-01T00:00:00.000Z" });
    const serverFor = createServerFinder(BUILTIN, config, send);
    return createApi({ base: BUILTIN, session, serverFor, onSignedOut: () => {}, fetch: send });
  };

  it("never goes to the server the directory names", async () => {
    const { asked, send } = fake(entry(OTHER));
    await api(send).requestLink("ana@acme.com");
    expect(asked.at(-1)?.url).toBe(`${OTHER}/v1/auth/magic-link`);
    expect(headers(asked.at(-1)).authorization).toBeUndefined();
    // What comes back to this page is finished here, and later requests stay here.
    await api(send).exchange("emailed");
    expect(asked.at(-1)?.url).toBe(`${BUILTIN}/v1/auth/magic-link/exchange`);
    await api(send).me();
    expect(asked.at(-1)?.url).toBe(`${BUILTIN}/v1/me`);
    expect(headers(asked.at(-1)).authorization).toBe("Bearer body.mac");
  });

  it("refuses a stream address of another host", async () => {
    const { send } = fake(entry(OTHER));
    await expect(api(send).enrolVoice("v")).rejects.toMatchObject({ code: "internal" });
  });

  it("drops a session kept from another server", () => {
    createSessionStore(BUILTIN).save({ token: "body.mac", expires_at: "2099-01-01T00:00:00.000Z" });
    expect(createSessionStore(BUILTIN).token()).toBe("body.mac");
    expect(createSessionStore(OTHER).token()).toBeNull();
    expect(createSessionStore(BUILTIN).token()).toBeNull();
  });

  it("does not look anything up when an emailed link is opened", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const { asked, send } = fake(entry(OTHER));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <App
          apiUrl={BUILTIN}
          directory={config}
          session={createSessionStore(BUILTIN)}
          linkToken="emailed"
          navigate={() => {}}
          fetch={send}
          language="en"
        />,
      ),
    );
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-action="confirm"]')?.click(),
    );
    expect(asked.map((a) => a.url)).toEqual([`${BUILTIN}/v1/auth/magic-link/exchange`]);
    act(() => root.unmount());
    host.remove();
  });
});

describe("connect-src", () => {
  it("allows this region, the directory and the suffixes, and no socket elsewhere", () => {
    expect(connectSources({})).toEqual(["'self'"]);
    expect(
      connectSources({
        VITE_API_URL: BUILTIN,
        VITE_DIRECTORY_URL: DIRECTORY,
        VITE_API_HOST_SUFFIXES: "ignis.test",
      }),
    ).toEqual([
      "'self'",
      BUILTIN,
      "wss://api.br.ignis.test",
      DIRECTORY,
      "https://ignis.test",
      "https://*.ignis.test",
    ]);
  });

  it("fails the build for a directory with no allowed hosts", () => {
    expect(() => connectSources({ VITE_DIRECTORY_URL: DIRECTORY })).toThrow(
      "VITE_API_HOST_SUFFIXES",
    );
  });
});
