// Shared HTTP routing types, status helpers, and body parsing for the gateway (AGENTS.md 13.5).
import { STATUS_CODES } from "node:http";
import type { ErrorBody } from "@ignis/contracts";
import type { IgnisEnv } from "../config.ts";
import type { Caller } from "./auth.ts";
import type { Reply } from "./company.ts";
import type { Connection, Session } from "./sessions.ts";

export const MAX_BODY_BYTES = 16 * 1024;
export const HOST_HEADER = /^([A-Za-z0-9.-]+|\[[0-9a-fA-F:]+\])(:\d{1,5})?$/;

export interface SocketData {
  session: Session;
  connection?: Connection;
}

const BAD_REQUEST: ErrorBody = { code: "bad_request", message: "the request is not valid" };
const ERRORS: Record<number, ErrorBody> = {
  400: BAD_REQUEST,
  401: { code: "unauthorized", message: "a valid bearer token is required" },
  403: { code: "forbidden", message: "not your session" },
  404: { code: "not_found", message: "not found" },
  409: { code: "conflict", message: "the session is not in a state that allows this" },
  422: { code: "invalid_body", message: "the body does not match the contract" },
  429: { code: "too_many_sessions", message: "too many open sessions: stop one first" },
  500: { code: "internal", message: "internal error" },
  503: { code: "not_ready", message: "a dependency is not reachable" },
};

export const WRONG_REGION: ErrorBody = {
  code: "wrong_region",
  message: "this company is served in another region",
};
export const NOT_ADMITTED: ErrorBody = {
  code: "not_admitted",
  message: "nobody pressed the room button",
};
export const NO_ACTIVE_MEETING: ErrorBody = {
  code: "no_active_meeting",
  message: "the room has no meeting now",
};
export const RATE_LIMITED: ErrorBody = { code: "rate_limited", message: "too many requests: wait" };
export const GUESTS_ONLY: ErrorBody = { code: "forbidden", message: "for guests only" };
export const SSO_REQUIRED: ErrorBody = {
  code: "sso_required",
  message: "sign in with your company's single sign-on",
};
export const SSO_NOT_CONFIGURED: ErrorBody = {
  code: "sso_not_configured",
  message: "single sign-on is not set up",
};
export const OLD_CONSENT: ErrorBody = {
  code: "consent_version",
  message: "that is not the current consent text",
};

export const errorBody = (status: number): ErrorBody => ERRORS[status] ?? BAD_REQUEST;
export const fail = (status: number): Response => Response.json(errorBody(status), { status });
export const empty = (status: number): Response => new Response(null, { status });

export const refuse = (status: number): Response =>
  Response.json(errorBody(status), {
    status,
    statusText: STATUS_CODES[status] ?? "",
    headers: { connection: "close" },
  });

/**
 * The scheme of the stream URL. The load balancer says how the client reached it; without that
 * header, only dev is plain. Of a list, the last value is the nearest proxy's.
 */
export function streamScheme(forwarded: string | null, env: IgnisEnv): "ws" | "wss" {
  const proto = forwarded?.split(",").at(-1)?.trim().toLowerCase();
  if (proto === "https") return "wss";
  if (proto === "http") return "ws";
  return env === "dev" ? "ws" : "wss";
}

/** `req.url` is only a path when the Host header cannot form a URL, so it is split by hand. */
export function target(url: string): { path: string; query: URLSearchParams } {
  const rest = url.startsWith("/") ? url : url.replace(/^[a-z]+:\/\/[^/]*/i, "");
  const mark = rest.indexOf("?");
  return {
    path: mark < 0 ? rest : rest.slice(0, mark),
    query: new URLSearchParams(mark < 0 ? "" : rest.slice(mark + 1)),
  };
}

/** A route that takes its body as bytes, not as JSON. */
export interface RawBody {
  maxBytes: number;
  /** The content type it must declare; any when absent. */
  type?: string;
}

/**
 * The parsed JSON body (undefined when empty), or the bytes of a `raw` route, or the status that
 * refuses it.
 */
export async function readBody(
  request: Request,
  raw?: RawBody,
): Promise<{ body: unknown } | { status: number }> {
  const max = raw?.maxBytes ?? MAX_BODY_BYTES;
  if (Number(request.headers.get("content-length") ?? 0) > max) return { status: 413 };
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > max) return { status: 413 };
  const type = request.headers.get("content-type");
  const declared = type?.split(";")[0]?.trim().toLowerCase();
  if (raw) {
    if (raw.type && declared !== raw.type) return { status: 415 };
    return { body: new Uint8Array(bytes) };
  }
  const json = declared === "application/json";
  if (!json) return type === null && !bytes.byteLength ? { body: undefined } : { status: 415 };
  // An empty body is allowed even when the client declares JSON.
  if (!bytes.byteLength) return { body: undefined };
  try {
    return { body: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    // The parser's message quotes the input: it is discarded.
    return { status: 400 };
  }
}

export interface Route {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  raw?: RawBody;
  /** A DELETE that takes a body; the others ignore one. */
  reads?: boolean;
  /** The pattern is what gets logged, never the path a client sent. */
  pattern: string;
  handle(
    request: Request,
    id: string,
    body: unknown,
    query: URLSearchParams,
    ip: string,
  ): Response | Promise<Response>;
}

/** Matches an incoming HTTP method and path against the gateway route table. */
export function match(
  routes: Route[],
  method: string,
  path: string,
): { route: Route; id: string } | null {
  const wanted = method === "HEAD" ? "GET" : method;
  const parts = path.split("/");
  for (const route of routes) {
    if (route.method !== wanted) continue;
    const pattern = route.pattern.split("/");
    if (pattern.length !== parts.length) continue;
    let id = "";
    const fits = pattern.every((piece, i) => {
      if (piece !== ":id") return piece === parts[i];
      id = parts[i] ?? "";
      return true;
    });
    if (fits) return { route, id };
  }
  return null;
}

/** Decodes a URL path parameter without throwing on malformed percent-encoding. */
export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export type IdentifyFn = (
  request: Request,
  header?: string | null,
  guests?: boolean,
) => Promise<Caller | 401 | 503>;

export type IdentifyOwnerFn = (request: Request) => Promise<Caller | 401 | 503>;

/** Builds a JSON-authenticated route handler wired through `identify` / `identifyOwner`. */
export function makeUserRoute(
  identify: IdentifyFn,
  identifyOwner: IdentifyOwnerFn,
): (
  method: Route["method"],
  pattern: string,
  run: (caller: Caller, id: string, body: unknown, query: URLSearchParams) => Promise<Reply>,
  guests?: boolean | "own_data",
) => Route {
  return (method, pattern, run, guests = false) => ({
    method,
    pattern,
    handle: async (request, id, body, query) => {
      const caller =
        guests === "own_data"
          ? await identifyOwner(request)
          : await identify(request, undefined, guests);
      if (typeof caller === "number") return fail(caller);
      const reply = await run(caller, id, body, query);
      if (reply.status === 204) return empty(204);
      if ("body" in reply) return Response.json(reply.body, { status: reply.status ?? 200 });
      const { status, code, message } = reply;
      return code && message ? Response.json({ code, message }, { status }) : fail(status);
    },
  });
}
