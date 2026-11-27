// The region directory (D-095): which server a company's sign-in goes to. Only the domain of an
// address is sent, with no token. Its answer decides where an email goes, so it is taken only for
// an https address under a suffix fixed at build time.
//
// The rules are those of crates/ignis-capture/src/directory.rs: change both together.
// vite.config.ts reads this file too: nothing here may need a browser.

const TIMEOUT_MS = 3000;
const MAX_REPLY = 4096;

export interface DirectoryConfig {
  /** The directory's address. */
  url: string;
  /** Hosts an answer may name: each one, or any name under it. */
  suffixes: string[];
}

/** A host name that is not an IP address: its last label starts with a letter. */
const HOST = /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/;

const parseSuffixes = (list: string): string[] =>
  list
    .split(",")
    .map((suffix) =>
      suffix
        .trim()
        .toLowerCase()
        .replace(/^\*?\./, ""),
    )
    .filter((suffix) => HOST.test(suffix));

const isLocal = (url: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

/** Null, so no lookup at all, without a usable address or without a single usable suffix. */
export function directoryConfig(url?: string, suffixes?: string): DirectoryConfig | null {
  const allowed = parseSuffixes(suffixes ?? "");
  try {
    const parsed = new URL(url ?? "");
    const safe = parsed.protocol === "https:" || (parsed.protocol === "http:" && isLocal(parsed));
    if (safe && allowed.length > 0) {
      return { url: parsed.href.replace(/\/+$/, ""), suffixes: allowed };
    }
  } catch {}
  return null;
}

/**
 * An answer's `api_url` as `https://host`, or null when it is refused: another scheme, a user, a
 * port, a path, a query, an IP address or a host outside the suffixes. Read as text, so that no
 * URL parser's rewriting comes in.
 */
export function allowedApiUrl(answer: unknown, suffixes: string[]): string | null {
  if (typeof answer !== "string") return null;
  const host = /^https:\/\/([a-z0-9.-]+)\/?$/i.exec(answer)?.[1]?.toLowerCase();
  if (!host || !HOST.test(host)) return null;
  const under = (suffix: string) => host === suffix || host.endsWith(`.${suffix}`);
  return suffixes.some(under) ? `https://${host}` : null;
}

/** The text after the last `@`: all of an address that the directory is ever told. */
export function domainOf(email: string): string | null {
  const at = email.lastIndexOf("@");
  const domain = at < 0 ? "" : email.slice(at + 1).trim();
  return domain.includes(".") && !/\s/.test(domain) ? domain : null;
}

/**
 * Where a sign-in for an address starts: the directory's answer, else `builtin`, also on any
 * failure or refusal.
 */
export function createServerFinder(
  builtin: string,
  config: DirectoryConfig | null,
  send: typeof fetch = (input, init) => fetch(input, init),
) {
  return async (email: string): Promise<string> => {
    const domain = domainOf(email);
    if (!config || !domain) return builtin;
    try {
      const response = await send(`${config.url}/v1/directory?${new URLSearchParams({ domain })}`, {
        method: "GET",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) return builtin;
      const body = await response.text();
      if (body.length > MAX_REPLY) return builtin;
      return allowedApiUrl(JSON.parse(body)?.api_url, config.suffixes) ?? builtin;
    } catch {
      return builtin;
    }
  };
}

/**
 * The `connect-src` of a build, from its variables. Throws, to fail the build, for a directory
 * that would be silently ignored.
 */
export function connectSources(env: Record<string, string | undefined>): string[] {
  const sources = new Set(["'self'"]);
  // This region's API: requests and the stream socket.
  if (env.VITE_API_URL) {
    const api = new URL(env.VITE_API_URL);
    sources.add(api.origin);
    sources.add(api.origin.replace(/^http/, "ws"));
  }
  if (env.VITE_DIRECTORY_URL) {
    const config = directoryConfig(env.VITE_DIRECTORY_URL, env.VITE_API_HOST_SUFFIXES);
    if (!config) {
      throw new Error(
        "VITE_DIRECTORY_URL needs an https address and VITE_API_HOST_SUFFIXES at least one host",
      );
    }
    sources.add(new URL(config.url).origin);
    // Other regions get sign-in requests only: no socket. `*.x` does not cover `x` itself.
    for (const suffix of config.suffixes) {
      sources.add(`https://${suffix}`);
      sources.add(`https://*.${suffix}`);
    }
  }
  return [...sources];
}
