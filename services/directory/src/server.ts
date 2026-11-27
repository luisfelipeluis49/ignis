// GET /v1/directory?domain= → { region, api_url } (docs/plans/M9-formats.md). No sign-in, no
// listing. Nothing about a request is logged: not the domain, not the address.
import { isIP } from "node:net";
import type { ErrorBody } from "@ignis/contracts";
import { normalizeDomain } from "./domain.ts";
import type { Directory } from "./entries.ts";
import { createLimiter } from "./limit.ts";

export type Log = (event: string, fields?: Record<string, string | number | undefined>) => void;

export const log: Log = (event, fields = {}) =>
  void process.stdout.write(
    `${JSON.stringify({ at: new Date().toISOString(), event, service: "directory", ...fields })}\n`,
  );

export interface Options {
  directory: Directory;
  /** Browser origins allowed to read the replies, compared exactly. */
  origins: ReadonlySet<string>;
  /** Proxies in front that each append to X-Forwarded-For. 0: the header is ignored. */
  proxyHops: number;
  /** Requests one address may make in 60 seconds. */
  rateLimit: number;
  now?: () => number;
}

/**
 * The client's address: the entry the outermost trusted proxy appended, counted from the right.
 * What is left of it came from the client and can say anything.
 */
export function clientAddress(
  forwardedFor: string | null,
  peer: string,
  proxyHops: number,
): string {
  if (proxyHops === 0) return peer;
  const address = forwardedFor?.split(",").at(-proxyHops)?.trim() ?? "";
  return isIP(address) ? address : peer;
}

const ERRORS = {
  400: { code: "bad_request", message: "the request is not valid" },
  404: { code: "not_found", message: "not found" },
  429: { code: "rate_limited", message: "too many requests: wait" },
  500: { code: "internal", message: "internal error" },
} satisfies Record<number, ErrorBody>;

const DOMAIN_UNKNOWN: ErrorBody = { code: "domain_unknown", message: "the domain is not listed" };

const reply = (status: number, body: unknown, headers: Record<string, string>) =>
  Response.json(body, { status, headers });

export function serve(options: Options & { port: number; hostname?: string }) {
  const allow = createLimiter(options.rateLimit, options.now);

  return Bun.serve({
    port: options.port,
    ...(options.hostname ? { hostname: options.hostname } : {}),
    development: false,
    maxRequestBodySize: 1024,
    fetch(request, server) {
      const url = new URL(request.url);
      // The load balancer's health check: never limited.
      if (url.pathname === "/v1/health" && request.method === "GET")
        return Response.json({ status: "ok" });

      const origin = request.headers.get("origin");
      const headers: Record<string, string> = { "cache-control": "no-store", vary: "origin" };
      if (origin && options.origins.has(origin)) headers["access-control-allow-origin"] = origin;

      const address = clientAddress(
        request.headers.get("x-forwarded-for"),
        server.requestIP(request)?.address ?? "",
        options.proxyHops,
      );
      if (!allow(address)) return reply(429, ERRORS[429], headers);

      if (url.pathname !== "/v1/directory") return reply(404, ERRORS[404], headers);
      if (request.method === "OPTIONS") {
        if (headers["access-control-allow-origin"]) headers["access-control-allow-methods"] = "GET";
        return new Response(null, { status: 204, headers });
      }
      if (request.method !== "GET") return reply(404, ERRORS[404], headers);

      const asked = url.searchParams.getAll("domain");
      const domain = asked.length === 1 ? normalizeDomain(asked[0] as string) : null;
      // An email address ends here: it is not looked up, kept or logged.
      if (!domain) return reply(400, ERRORS[400], headers);
      const entry = options.directory.get(domain);
      return entry ? reply(200, entry, headers) : reply(404, DOMAIN_UNKNOWN, headers);
    },
    // Never the error's message or the request: either can quote what was asked.
    error(error) {
      log("request_failed", { code: error.name });
      return reply(500, ERRORS[500], {});
    },
  });
}
