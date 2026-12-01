// HTTP API and socket upgrade (AGENTS.md 13.1, 13.5) on Bun.serve. Nothing here may let Bun print
// a request or an error: development mode is off and every failure is logged by code only.
import { createHash, timingSafeEqual } from "node:crypto";
import { STATUS_CODES } from "node:http";
import {
  type DevSayRequest,
  type ErrorBody,
  type VoiceprintEnrolRequest,
  validateDeviceSessionRequest,
  validateDevSayRequest,
  validatePracticeStartRequest,
  validateRoomJoinRequest,
  validateVoiceprintEnrolRequest,
} from "@ignis/contracts";
import type { AsrAdapter } from "../asr/types.ts";
import type { DemoLoginConfig, IgnisEnv } from "../config.ts";
import { devId } from "../dev/ids.ts";
import type { CalendarPort } from "../integrations/calendar.ts";
import { IDENTITY_SIGNATURE_HEADER, type IdentityPort } from "../integrations/identity.ts";
import type { ObjectStore } from "../integrations/objects.ts";
import { DEFAULT_SETTINGS, DEV_USED_AS_IS, type DecisionSettings } from "../intelligence/index.ts";
import type { PragmaticEntry } from "../intelligence/pragmatics.ts";
import { errorCode, type Log } from "../log.ts";
import { NEXT_MEETING_MS, nextMeetingStart, readCalendars } from "../memory/meeting.ts";
import type { PackStore } from "../memory/packstore.ts";
import { FakeModel } from "../models/fake.ts";
import type { ModelPort } from "../models/types.ts";
import { PRACTICE_STREAM_PATH, type PracticeSessions } from "../practice/registry.ts";
import { approvedCatalogue } from "../pragmatics.ts";
import { WrongRegion } from "../region.ts";
import type { Dependencies } from "../storage/ready.ts";
import type { AskedWordAudio } from "../tts/cache.ts";
import { createVoice, VOICE_CONSENT_VERSION, type VoiceOptions } from "../voice/index.ts";
import { auditRoutes } from "./audit.ts";
import {
  authenticate,
  authenticateClosed,
  type Caller,
  deviceBearer,
  type People,
  sessionToken,
  socketCredentials,
} from "./auth.ts";
import { type ClusterTransport, GatewayCluster } from "./cluster.ts";
import { companyRoutes, type Reply } from "./company.ts";
import { dataRoutes } from "./data.ts";
import { devLanguage } from "./devlanguage.ts";
import { JOIN_WAIT_MS } from "./door.ts";
import { createFastLog, type FastLog } from "./fastlog.ts";
import { newId } from "./ids.ts";
import { insightRoutes } from "./insights.ts";
import { type IntegrationOptions, integrationRoutes } from "./integrations.ts";
import { LINE_READS_PER_WINDOW, meRoutes } from "./me.ts";
import { Meetings } from "./meetings.ts";
import { createPlanner } from "./planner.ts";
import { memoryRateLimiter, type RateLimiter, rateKey } from "./ratelimit.ts";
import type { SlowPathDeps } from "./record.ts";
import { memoryTokenRevocation, type TokenRevocation } from "./revocation.ts";
import { RoomMeeting } from "./room.ts";
import { deviceInRegion, roomRoutes } from "./rooms.ts";
import {
  type Connection,
  SESSION_SWEEP_MS,
  type Session,
  type SessionLimits,
  Sessions,
} from "./sessions.ts";
import {
  otherRegionCors,
  PREFLIGHT,
  type SignInOptions,
  signInRoutes,
  webAppCors,
  webAppPath,
} from "./signin.ts";
import { ssoRoutes } from "./sso.ts";
import { MAX_CSV_BYTES, termRoutes } from "./terms.ts";
import { transcriptRoutes } from "./transcript.ts";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_WEBHOOK_BYTES = 64 * 1024;
const SIGNATURE_HEADER = "x-nango-hmac-sha256";
/** Bun's own limit answers without our error body, so it is only the backstop. */
const HARD_BODY_BYTES = 1024 * 1024;
/** A 20 ms Opus packet and a client message are both far smaller than this. */
const MAX_SOCKET_MESSAGE_BYTES = 8 * 1024;
const HTTP_IDLE_SECONDS = 72;

export interface GatewayOptions {
  env: IgnisEnv;
  signingKey: string;
  /** The deployment's: another region's company is refused (D-099). */
  region: string;
  /** Dev-only TLS keypair passed directly to Bun.serve for local load testing. */
  tls?: { cert: string; key: string };
  /**
   * This region's public API (IGNIS_API_URL). With it stream_url is built from it and never from
   * the request's headers; without it, from the Host header.
   */
  apiUrl?: string;
  /** Who may act, read on every request and socket. */
  people: People;
  /** Magic-link sign-in; it needs `slow`. Without it there is none. */
  signIn?: SignInOptions;
  /** How long a phone waits for the room's button (D-067); JOIN_WAIT_MS unless given. */
  joinWaitMs?: number;
  /** Limits the room and device routes; with it and `slow` they exist. */
  limiter?: RateLimiter;
  /** Revoked bearer token store (`POST /v1/auth/sign-out`, D-110); memory by default. */
  revocation?: TokenRevocation;
  dependencies: Pick<Dependencies, "check">;
  asr: AsrAdapter;
  /** The recogniser of system audio, when it differs (speakers told apart). */
  systemAsr?: AsrAdapter;
  limits?: SessionLimits;
  /** The judge and suggestion model; by default one that says nothing. */
  model?: ModelPort;
  /** For misreading alerts and culture spans: the approved catalogue unless given. */
  pragmatics?: readonly PragmaticEntry[];
  /** Deadlines, thresholds and the life of a card. */
  decision?: DecisionSettings;
  log: Log;
  fastLog?: FastLog;
  /** The clock of session expiry; tests move it. */
  now?: () => number;
  /** The queue and the storage. Without them nothing is kept and /me does not exist. */
  slow?: SlowPathDeps;
  /** Says asked words aloud down the meeting socket (D-033). */
  speech?: AskedWordAudio;
  /**
   * Where practice sessions are recorded for the practice service; without it there is no
   * /me/practice. `url` is that service's ws(s) address when it is not this host (a load
   * balancer routes it otherwise, D-021).
   */
  practice?: { sessions: PracticeSessions; url?: string };
  /** Calendar and Slack connections; it needs `slow`. Without it nothing connects. */
  integrations?: IntegrationOptions;
  /** SSO and SCIM (D-029); it needs `signIn`. Without it single sign-on is not set up. */
  identity?: IdentityPort | null;
  /** Reads calendars for grouping (9.4); it needs `slow`. Without it nobody is grouped. */
  calendar?: CalendarPort | null;
  /** Where context packs are kept besides memory. */
  packs?: PackStore;
  /**
   * Voice recognition (D-055, D-056), when IGNIS_VOICEPRINTS is on; it needs `slow`. Without it
   * there is no voice route, enrolment or matching.
   */
  voice?: VoiceOptions;
  /** Where export files are; without it POST /me/export answers 503. */
  exports?: ObjectStore | null;
  /** Shared Valkey or in-memory cluster transport for multi-instance gateway coordination. */
  cluster?: ClusterTransport;
  /** Items per page of /me/words and /me/reports. */
  pageSize?: number;
  /** Dev-only static credential sign-in (D-144). Ignored outside IGNIS_ENV=dev. */
  demoLogin?: DemoLoginConfig;
}

interface SocketData {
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
const errorBody = (status: number): ErrorBody => ERRORS[status] ?? BAD_REQUEST;

const HOST_HEADER = /^([A-Za-z0-9.-]+|\[[0-9a-fA-F:]+\])(:\d{1,5})?$/;

const fail = (status: number) => Response.json(errorBody(status), { status });
const empty = (status: number) => new Response(null, { status });

/**
 * The scheme of the stream URL. The load balancer says how the client reached it; without that
 * header, only dev is plain. Of a list, the last value is the nearest proxy's.
 */
function streamScheme(forwarded: string | null, env: IgnisEnv): "ws" | "wss" {
  const proto = forwarded?.split(",").at(-1)?.trim().toLowerCase();
  if (proto === "https") return "wss";
  if (proto === "http") return "ws";
  return env === "dev" ? "ws" : "wss";
}

const refuse = (status: number) =>
  Response.json(errorBody(status), {
    status,
    statusText: STATUS_CODES[status] ?? "",
    headers: { connection: "close" },
  });

/** `req.url` is only a path when the Host header cannot form a URL, so it is split by hand. */
function target(url: string): { path: string; query: URLSearchParams } {
  const rest = url.startsWith("/") ? url : url.replace(/^[a-z]+:\/\/[^/]*/i, "");
  const mark = rest.indexOf("?");
  return {
    path: mark < 0 ? rest : rest.slice(0, mark),
    query: new URLSearchParams(mark < 0 ? "" : rest.slice(mark + 1)),
  };
}

/** A route that takes its body as bytes, not as JSON. */
interface RawBody {
  maxBytes: number;
  /** The content type it must declare; any when absent. */
  type?: string;
}

/**
 * The parsed JSON body (undefined when empty), or the bytes of a `raw` route, or the status that
 * refuses it.
 */
async function readBody(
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

const WRONG_REGION: ErrorBody = {
  code: "wrong_region",
  message: "this company is served in another region",
};
const NOT_ADMITTED: ErrorBody = {
  code: "not_admitted",
  message: "nobody pressed the room button",
};
const NO_ACTIVE_MEETING: ErrorBody = {
  code: "no_active_meeting",
  message: "the room has no meeting now",
};

const RATE_LIMITED: ErrorBody = { code: "rate_limited", message: "too many requests: wait" };
const GUESTS_ONLY: ErrorBody = { code: "forbidden", message: "for guests only" };
const SSO_REQUIRED: ErrorBody = {
  code: "sso_required",
  message: "sign in with your company's single sign-on",
};
const SSO_NOT_CONFIGURED: ErrorBody = {
  code: "sso_not_configured",
  message: "single sign-on is not set up",
};
/** A directory user's event carries every attribute its provider has. */
const MAX_IDENTITY_WEBHOOK_BYTES = 256 * 1024;
const OLD_CONSENT: ErrorBody = {
  code: "consent_version",
  message: "that is not the current consent text",
};

interface Route {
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

function match(routes: Route[], method: string, path: string): { route: Route; id: string } | null {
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

export function createGateway(options: GatewayOptions) {
  const { env, signingKey, region, dependencies, log } = options;
  const { asr, now, systemAsr, limits, slow } = options;
  // The development glossary stays in dev beside the company's, and nowhere else.
  const devTerms = env === "dev" ? DEV_USED_AS_IS : [];
  const cluster = options.cluster ? new GatewayCluster(options.cluster) : undefined;
  const meetings = new Meetings(cluster, log);
  const pragmatics = options.pragmatics ?? approvedCatalogue();
  const voice = slow && options.voice ? createVoice(slow.storage, options.voice) : undefined;
  const sessions = new Sessions(
    asr,
    log,
    now,
    systemAsr,
    limits,
    {
      model: options.model ?? new FakeModel(),
      settings: options.decision ?? DEFAULT_SETTINGS,
      log: options.fastLog ?? createFastLog(),
      terms: devTerms,
      pragmatics,
    },
    slow,
    options.speech,
    slow && {
      meetings,
      planner: createPlanner({
        meetings,
        storage: slow.storage,
        calendar: options.calendar ?? null,
        log,
        extra: devTerms,
      }),
      packs: options.packs,
    },
    voice,
    cluster,
  );
  /** Resolves once the slow path's events and cluster bus can arrive. */
  const subscribed = Promise.all([
    slow?.queue
      .subscribe((notification) => sessions.notify(notification))
      .catch((error) => log("notify_failed", { code: errorCode(error) })),
    sessions.ready(),
  ]);

  const { people } = options;
  const revocation = options.revocation ?? memoryTokenRevocation();
  /** The caller, or the status that refuses them. */
  async function identify(
    request: Request,
    header = request.headers.get("authorization"),
    guests = false,
  ): Promise<Caller | 401 | 503> {
    try {
      return (
        (await authenticate(header, signingKey, region, env, people, guests, revocation)) ?? 401
      );
    } catch (error) {
      if (error instanceof WrongRegion) throw error;
      log("auth_unavailable", { code: errorCode(error) });
      return 503;
    }
  }

  /**
   * Who may delete their own data and see how a job went: anybody signed in, a guest too (D-080),
   * and a deactivated person with a data link (D-089, D-092).
   */
  async function identifyOwner(request: Request): Promise<Caller | 401 | 503> {
    const found = await identify(request, undefined, true);
    if (found !== 401) return found;
    try {
      const authorization = request.headers.get("authorization");
      return (
        (await authenticateClosed(authorization, signingKey, region, env, people, revocation)) ??
        401
      );
    } catch (error) {
      if (error instanceof WrongRegion) throw error;
      log("auth_unavailable", { code: errorCode(error) });
      return 503;
    }
  }

  const devices = slow?.storage.devices;

  /** The room device behind the header, as an identity that matches its own session only. */
  async function identifyDevice(request: Request) {
    const token = deviceBearer(request.headers.get("authorization"));
    if (!token || !slow) return 401;
    try {
      const device = await deviceInRegion(slow.storage, token, region);
      if (!device) return 401;
      const { company_id, device_id } = device;
      const identity = { company_id, user_id: device_id, role: "member" as const };
      return { ...device, identity, token };
    } catch (error) {
      if (error instanceof WrongRegion) throw error;
      log("auth_unavailable", { code: errorCode(error) });
      return 503;
    }
  }

  /** A person's session, or a device's own; the status that refuses the caller otherwise. */
  async function findSession(
    request: Request,
    id: string,
    authorization = request.headers.get("authorization"),
  ) {
    // Which kind of token it is says who is asking: a device's has no signature part.
    if (!deviceBearer(authorization)) {
      const caller = await identify(request, authorization, true);
      if (typeof caller === "number") return caller;
      // A guest (D-054) reaches their own enrolment session and nothing else.
      if (caller.account.role === "guest") {
        const own = await sessions.find(id, caller.identity);
        if (typeof own === "number" || !own.enrol) return 401;
      }
      const session = await sessions.find(id, caller.identity);
      return { session, identity: caller.identity, account: caller.account };
    }
    const device = await identifyDevice(request);
    if (typeof device === "number") return device;
    const found = await sessions.find(id, device.identity);
    // Nothing of anybody else's is revealed to a device.
    const session = typeof found !== "number" && found.device ? found : (404 as const);
    return { session, identity: device.identity, account: null };
  }

  const apiSockets = options.apiUrl?.replace(/^http/, "ws");

  /** The ws(s) address of this API; null for a bad Host header when it is taken from that. */
  function streamBase(request: Request): string | null {
    if (apiSockets) return apiSockets;
    const host = request.headers.get("host") ?? "";
    if (!HOST_HEADER.test(host)) return null;
    // TLS, where there is any, ends at the load balancer.
    const scheme = streamScheme(request.headers.get("x-forwarded-proto"), env);
    return `${scheme}://${host}`;
  }

  /** Where the socket of a session is; null as streamBase. */
  function streamUrl(request: Request, session_id: string): string | null {
    const base = apiSockets ?? streamBase(request);
    if (!base) return null;
    const withTls =
      !apiSockets && options.tls && !request.headers.get("x-forwarded-proto")
        ? base.replace(/^ws:/, "wss:")
        : base;
    return `${withTls}/v1/stream?session=${session_id}`;
  }

  /** The device's button: a meeting under its room's profile (D-061). */
  async function startRoom(request: Request, body: unknown): Promise<Response> {
    const device = await identifyDevice(request);
    if (typeof device === "number") return fail(device);
    if (!validateDeviceSessionRequest(body)) return fail(422);
    const session_id = newId("ses");
    const meeting_id = newId("mtg");
    const stream_url = streamUrl(request, session_id);
    if (!stream_url || !devices) return fail(400);
    const pair = "en__pt-BR";
    const settings = await devices.startSession(device.token, session_id, meeting_id, pair);
    if (!settings) return fail(401);
    const { profile } = settings;
    const { company_id, device_id, room_id } = device;
    const room = new RoomMeeting({
      companyId: company_id,
      roomId: room_id,
      roomName: settings.name,
      meetingId: meeting_id,
      profile,
      interpreterAllowed: settings.interpreter_allowed,
      greetingOn: settings.greeting_on,
    });
    await sessions.createRoom(device_id, session_id, room);
    log("session_created", { session_id, company_id });
    return Response.json({ session_id, stream_url, meeting_id, profile });
  }

  /** Ends what a person who was deactivated elsewhere still has open. */
  async function recheck(): Promise<void> {
    for (const who of sessions.connected()) {
      try {
        const account = await people({ ...who, role: "member" });
        if (account?.status !== "active") sessions.revoke(who.company_id, who.user_id);
      } catch (error) {
        log("auth_unavailable", { code: errorCode(error) });
      }
    }
    // Revoked by the operator, or through another task.
    for (const { company_id, device_id } of sessions.roomDevices()) {
      try {
        if (devices && !(await devices.active(device_id))) sessions.revoke(company_id, device_id);
      } catch (error) {
        log("auth_unavailable", { code: errorCode(error) });
      }
    }
  }

  // 13.5 defines no body for health, ready, stop or say: none is invented.
  const routes: Route[] = [
    { method: "GET", pattern: "/v1/health", handle: () => empty(200) },
    {
      method: "GET",
      pattern: "/v1/ready",
      handle: async () => {
        try {
          await dependencies.check();
        } catch (error) {
          log("not_ready", { code: errorCode(error) });
          return fail(503);
        }
        return empty(200);
      },
    },
    {
      method: "POST",
      pattern: "/v1/sessions",
      handle: async (request, _id, body) => {
        if (deviceBearer(request.headers.get("authorization"))) return startRoom(request, body);
        const caller = await identify(request);
        if (typeof caller === "number") return fail(caller);
        const { identity } = caller;
        // The body is empty: mode and profile come in session.start.
        if (body !== undefined && JSON.stringify(body) !== "{}") return fail(422);
        const host = request.headers.get("host") ?? "";
        if (!HOST_HEADER.test(host)) return fail(400);
        const session = await sessions.create(identity, caller.account);
        if (!session) return fail(429);
        log("session_created", {
          session_id: session.id,
          user_id: identity.user_id,
          company_id: identity.company_id,
        });
        const stream_url = streamUrl(request, session.id);
        return Response.json({ session_id: session.id, stream_url });
      },
    },
    {
      method: "POST",
      pattern: "/v1/sessions/:id/stop",
      handle: async (request, id) => {
        const found = await findSession(request, id);
        if (typeof found === "number") return fail(found);
        const { session, identity } = found;
        // A practice is not a session of this process: the practice service is told.
        if (session === 404 && options.practice) {
          const owner = await options.practice.sessions.find(id);
          if (owner?.company_id !== identity.company_id) return fail(404);
          if (owner.user_id !== identity.user_id) return fail(403);
          await options.practice.sessions.end(id);
          log("session_stopped", { session_id: id });
          return empty(204);
        }
        if (typeof session === "number") return fail(session);
        await sessions.stop(session);
        log("session_stopped", { session_id: session.id });
        return empty(204);
      },
    },
  ];

  const { practice } = options;
  if (practice) {
    routes.push({
      method: "POST",
      pattern: "/v1/me/practice",
      handle: async (request, _id, body) => {
        const caller = await identify(request);
        if (typeof caller === "number") return fail(caller);
        const { identity } = caller;
        if (body !== undefined && !validatePracticeStartRequest(body)) return fail(422);
        const own = streamBase(request);
        if (!own) return fail(400);
        const session_id = newId("ses");
        try {
          await practice.sessions.create(session_id, identity);
        } catch (error) {
          log("practice_unrecorded", { session_id, code: errorCode(error) });
          return fail(503);
        }
        const { user_id, company_id } = identity;
        log("session_created", { session_id, user_id, company_id });
        const base = practice.url ?? own;
        const stream_url = `${base}${PRACTICE_STREAM_PATH}?session=${session_id}`;
        return Response.json({ session_id, stream_url });
      },
    });
  }

  if (env === "dev") {
    routes.push({
      method: "POST",
      pattern: "/v1/dev/sessions/:id/say",
      handle: async (request, id, body) => {
        const found = await findSession(request, id);
        if (typeof found === "number") return fail(found);
        const { session } = found;
        if (typeof session === "number") return fail(session);
        if (!validateDevSayRequest(body)) return fail(422);
        const { text, speaker_user_id, source } = body as DevSayRequest;
        const ok = await sessions.devSay(session.id, text, source, speaker_user_id, (line) => {
          session.connection?.fakeStream(source)?.inject(line, devLanguage(line));
        });
        if (!ok) return fail(409);
        return empty(204);
      },
    });
  }

  const signIn =
    slow && options.signIn
      ? signInRoutes(
          slow.storage.signIn,
          (email) => slow.storage.sso.required(email, region),
          signingKey,
          region,
          env,
          async (person) => (await slow.storage.forCompany(person).company()).region,
          options.signIn,
          log,
        )
      : null;
  if (signIn) {
    const refuseSignIn = (status: number) => {
      if (status === 403) return Response.json(SSO_REQUIRED, { status });
      return status === 429 ? Response.json(RATE_LIMITED, { status }) : fail(status);
    };
    routes.push(
      {
        method: "POST",
        pattern: "/v1/auth/magic-link",
        handle: async (_request, _id, body, _query, ip) => {
          const status = await signIn.request(body, ip);
          return status === 202 ? Response.json({}, { status }) : refuseSignIn(status);
        },
      },
      {
        method: "POST",
        pattern: "/v1/auth/magic-link/exchange",
        handle: async (_request, _id, body, _query, ip) => {
          const result = await signIn.exchange(body, ip);
          if (typeof result === "number") return refuseSignIn(result);
          return Response.json(result, { headers: { "cache-control": "no-store" } });
        },
      },
    );
  }

  if (env === "dev" && options.demoLogin) {
    const demo = options.demoLogin;
    const demoLimiter = options.limiter ?? memoryRateLimiter();
    const digest = (value: string) => createHash("sha256").update(value).digest();
    const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
    routes.push({
      method: "POST",
      pattern: "/v1/auth/demo",
      handle: async (_request, _id, body, _query, ip) => {
        if (!(await demoLimiter.take(rateKey(signingKey, "demo-login", ip), 10)))
          return Response.json(RATE_LIMITED, { status: 429 });
        if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400);
        const { email, password } = body as Record<string, unknown>;
        if (typeof email !== "string" || typeof password !== "string") return fail(400);
        const emailOk = same(email.trim().toLowerCase(), demo.email);
        const passwordOk = same(password, demo.password);
        if (!emailOk || !passwordOk) {
          return Response.json(
            { code: "invalid_credentials", message: "invalid credentials" },
            { status: 401, headers: { "cache-control": "no-store" } },
          );
        }
        return Response.json(
          sessionToken(
            { company_id: devId("cmp_dev"), user_id: devId("usr_ana"), role: "admin" },
            signingKey,
            region,
            "dev",
          ),
          { headers: { "cache-control": "no-store" } },
        );
      },
    });
  }

  /** A route of a signed-in person; `guests` admits a guest too (D-054). */
  const userRoute = (
    method: Route["method"],
    pattern: string,
    run: (caller: Caller, id: string, body: unknown, query: URLSearchParams) => Promise<Reply>,
    /** True admits guests; "own_data" also whoever may only delete (D-089, D-092). */
    guests: boolean | "own_data" = false,
  ): Route => ({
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

  routes.push(
    userRoute(
      "POST",
      "/v1/auth/sign-out",
      async (caller) => {
        const ttl = caller.token ? caller.token.exp - Math.floor(Date.now() / 1000) : 0;
        if (caller.token?.jti && ttl > 0) {
          try {
            await revocation.revoke(caller.token.jti, ttl);
          } catch (error) {
            log("auth_unavailable", { code: errorCode(error) });
            return { status: 503 };
          }
        }
        return { status: 204 };
      },
      "own_data",
    ),
  );

  const sso =
    slow && options.signIn
      ? ssoRoutes(slow.storage, {
          identity: options.identity ?? null,
          url: options.signIn.url,
          email: options.signIn.email,
          limiter: options.signIn.limiter,
          signingKey,
          region,
          env,
          log,
          ended: async (company_id, user_id) => {
            sessions.discardEnrolments(company_id, user_id);
            sessions.revoke(company_id, user_id);
            try {
              await options.practice?.sessions.endFor({ company_id, user_id });
            } catch (error) {
              // The practice service rechecks the account by itself.
              log("practice_not_ended", { company_id, user_id, code: errorCode(error) });
            }
          },
        })
      : null;
  if (sso) {
    const refuseSso = (status: number) => {
      if (status === 404) return Response.json(SSO_NOT_CONFIGURED, { status });
      return status === 429 ? Response.json(RATE_LIMITED, { status }) : fail(status);
    };
    const signInWith = (
      pattern: string,
      run: (body: unknown, ip: string) => Promise<object | number>,
    ): Route => ({
      method: "POST",
      pattern,
      handle: async (_request, _id, body, _query, ip) => {
        const result = await run(body, ip);
        if (typeof result === "number") return refuseSso(result);
        return Response.json(result, { headers: { "cache-control": "no-store" } });
      },
    });
    routes.push(
      signInWith("/v1/auth/sso/start", sso.start),
      signInWith("/v1/auth/sso/exchange", sso.exchange),
      userRoute("GET", "/v1/company/sso", (who) => sso.read(who)),
      userRoute("PUT", "/v1/company/sso", (who, _id, body) => sso.save(who, body)),
      {
        // The link opens the company's set-up pages to whoever holds it: never cached.
        method: "POST",
        pattern: "/v1/company/sso/portal-link",
        handle: async (request, _id, body) => {
          const caller = await identify(request);
          if (typeof caller === "number") return fail(caller);
          const reply = await sso.portalLink(caller, body);
          const headers = { "cache-control": "no-store" };
          if ("body" in reply) return Response.json(reply.body, { headers });
          const { status, code, message } = reply;
          return code && message ? Response.json({ code, message }, { status }) : fail(status);
        },
      },
      {
        // No bearer token: the signature over the body is what is checked.
        method: "POST",
        pattern: "/v1/integrations/workos/webhook",
        raw: { maxBytes: MAX_IDENTITY_WEBHOOK_BYTES },
        handle: async (request, _id, body) => {
          const signature = request.headers.get(IDENTITY_SIGNATURE_HEADER);
          const status = await sso.webhook(body as Uint8Array, signature);
          return status === 204 ? empty(204) : fail(status);
        },
      },
    );
  }

  const integrations =
    slow && integrationRoutes(slow.storage, options.integrations ?? { port: null }, log);

  if (slow && integrations) {
    const terms = termRoutes(slow.storage);
    const auditLog = auditRoutes(slow.storage);
    const insights = insightRoutes(slow.storage);
    const me = meRoutes(slow.storage, options.pageSize);
    const lineReads = options.limiter ?? memoryRateLimiter();
    const company = companyRoutes(slow.storage, {
      log,
      deactivated: (company_id, user_id) => sessions.revoke(company_id, user_id),
      limiter: options.limiter ?? memoryRateLimiter(),
      signingKey,
    });
    const data = dataRoutes(slow.storage, {
      exports: options.exports ?? null,
      integrations,
      log,
      // What is live ends before the data goes: it would only be written back.
      ending: async (company_id, user_id) => {
        sessions.discardEnrolments(company_id, user_id);
        sessions.revoke(company_id, user_id);
        await options.practice?.sessions.endFor({ company_id, user_id });
      },
    });
    const transcripts = transcriptRoutes(slow.storage, {
      model: options.model,
      pragmatics,
      limiter: options.limiter ?? memoryRateLimiter(),
      signingKey,
      pageSize: options.pageSize,
      log,
    });
    /** What other people said: members only, and never cached on the way. */
    const reading = (
      pattern: string,
      run: (caller: Caller, id: string, query: URLSearchParams) => Promise<object | number>,
    ): Route => ({
      method: "GET",
      pattern,
      handle: async (request, id, _body, query) => {
        const caller = await identify(request);
        if (typeof caller === "number") return fail(caller);
        const found = await run(caller, id, query);
        if (found === 429) return Response.json(RATE_LIMITED, { status: 429 });
        if (typeof found === "number") return fail(found);
        return Response.json(found, { headers: { "cache-control": "no-store" } });
      },
    });
    const mine = async (result: Promise<object | number>): Promise<Reply> => {
      const found = await result;
      return typeof found === "number" ? { status: found } : { body: found };
    };
    routes.push(
      // A guest's page needs to know who it is.
      userRoute("GET", "/v1/me", (who) => company.me(who), true),
      userRoute("PATCH", "/v1/me", (who, _id, body) => company.updateMe(who, body)),
      userRoute("GET", "/v1/me/consents/shared_transcript", async (who) => ({
        body: await me.sharedTranscriptConsent(who.identity),
      })),
      userRoute("PUT", "/v1/me/consents/shared_transcript", async (who, _id, body) => {
        const found = await me.setSharedTranscriptConsent(who.identity, body);
        if (typeof found === "number") return { status: found };
        return "status" in found ? found : { body: found };
      }),
      // D-080: guests too, for their own data. Not a deactivated person (D-092).
      userRoute("POST", "/v1/me/export", (who, _id, body) => data.export(who, body), true),
      // D-089: a deactivated person too, for the deletion of their own data.
      {
        // It carries its confirmation.
        ...userRoute(
          "DELETE",
          "/v1/me/data",
          (who, _id, body) => data.deleteMine(who, body),
          "own_data",
        ),
        reads: true,
      },
      userRoute("POST", "/v1/company/members/:id/delete-data", (who, id, body) =>
        data.deleteMember(who, id, body),
      ),
      {
        // The link in it is the person's data to whoever holds it: never cached.
        method: "GET",
        pattern: "/v1/me/jobs/:id",
        handle: async (request, id) => {
          const caller = await identifyOwner(request);
          if (typeof caller === "number") return fail(caller);
          const reply = await data.job(caller, id);
          const headers = { "cache-control": "no-store" };
          if ("body" in reply) return Response.json(reply.body, { headers });
          const { status, code, message } = reply;
          return Response.json({ code, message }, { status });
        },
      },
      {
        // D-091: what a guest said. Guests only, and never cached on the way.
        method: "GET",
        pattern: "/v1/me/lines",
        handle: async (request, _id, _body, query) => {
          const caller = await identify(request, undefined, true);
          if (typeof caller === "number") return fail(caller);
          if (caller.account.role !== "guest") return Response.json(GUESTS_ONLY, { status: 403 });
          const key = rateKey(signingKey, "lines", caller.identity.user_id);
          if (!(await lineReads.take(key, LINE_READS_PER_WINDOW)))
            return Response.json(RATE_LIMITED, { status: 429 });
          const found = await me.lines(caller.identity, query);
          if (typeof found === "number") return fail(found);
          return Response.json(found, { headers: { "cache-control": "no-store" } });
        },
      },
      reading("/v1/me/meetings", (who, _id, query) => transcripts.meetings(who, query)),
      reading("/v1/meetings/:id/transcript", (who, id, query) =>
        transcripts.transcript(who, id, query),
      ),
      userRoute("GET", "/v1/me/words", (who, _id, _body, query) =>
        mine(me.words(who.identity, query)),
      ),
      userRoute("GET", "/v1/me/reports", (who, _id, _body, query) =>
        mine(me.reports(who.identity, query)),
      ),
      userRoute("GET", "/v1/me/reports/:id", (who, id) => mine(me.report(who.identity, id))),
      userRoute("GET", "/v1/me/next-meeting", async (who) => {
        // Read for this person alone, and kept nowhere. No calendar service: no next meeting.
        const found = options.calendar
          ? await readCalendars(
              slow.storage.forCompany(who.identity),
              options.calendar,
              Date.now(),
              (error) => log("calendar_failed", { code: errorCode(error) }),
              NEXT_MEETING_MS,
            )
          : [];
        const start = nextMeetingStart(found, who.account.email, Date.now());
        return { body: { starts_at: start === null ? null : new Date(start).toISOString() } };
      }),
      userRoute("GET", "/v1/company/plan", (who) => company.plan(who)),
      userRoute("GET", "/v1/me/digest", (who, _id, _body, query) =>
        mine(me.digest(who.identity, query, who.account.native_language)),
      ),
      userRoute("GET", "/v1/company/members", (who, _id, _body, query) =>
        company.members(who, query),
      ),
      userRoute("POST", "/v1/company/members", (who, _id, body) => company.addMember(who, body)),
      userRoute("PATCH", "/v1/company/members/:id", (who, id, body) =>
        company.updateMember(who, id, body),
      ),
      userRoute("POST", "/v1/company/guests", (who, _id, body) => company.addGuest(who, body)),
      userRoute("GET", "/v1/company/audit", (who, _id, _body, query) => auditLog.list(who, query)),
      userRoute("GET", "/v1/company/insights", (who, _id, _body, query) =>
        insights.read(who, query),
      ),
      {
        // CSV, not JSON.
        method: "GET",
        pattern: "/v1/company/audit/export",
        handle: async (request, _id, _body, query) => {
          const caller = await identify(request);
          if (typeof caller === "number") return fail(caller);
          const reply = await auditLog.export(caller, query);
          if (!("body" in reply)) {
            const { status, code, message } = reply;
            return code && message ? Response.json({ code, message }, { status }) : fail(status);
          }
          return new Response(reply.body as string, {
            headers: {
              "content-type": "text/csv; charset=utf-8",
              "content-disposition": 'attachment; filename="audit.csv"',
              "cache-control": "no-store",
            },
          });
        },
      },
      userRoute("GET", "/v1/company/settings", (who) => company.settings(who)),
      userRoute("PUT", "/v1/company/settings", (who, _id, body) => company.saveSettings(who, body)),
      userRoute("GET", "/v1/company/terms", (who, _id, _body, query) => terms.list(who, query)),
      userRoute("POST", "/v1/company/terms", (who, _id, body) => terms.create(who, body)),
      {
        ...userRoute("POST", "/v1/company/terms/import", (who, _id, body) =>
          terms.import(who, body),
        ),
        raw: { maxBytes: MAX_CSV_BYTES, type: "text/csv" },
      },
      userRoute("POST", "/v1/company/terms/:id/approve", (who, id) => terms.approve(who, id)),
      userRoute("POST", "/v1/company/terms/:id/reject", (who, id) => terms.reject(who, id)),
      {
        // No bearer token: the signature over the body is what is checked.
        method: "POST",
        pattern: "/v1/integrations/webhook",
        raw: { maxBytes: MAX_WEBHOOK_BYTES },
        handle: async (request, _id, body) => {
          const signature = request.headers.get(SIGNATURE_HEADER);
          const status = await integrations.webhook(body as Uint8Array, signature);
          return status === 204 ? empty(204) : fail(status);
        },
      },
      userRoute("GET", "/v1/integrations", (who) => integrations.list("company", who)),
      userRoute("POST", "/v1/integrations/:id/connect", (who, id) =>
        integrations.connect("company", who, id),
      ),
      userRoute("DELETE", "/v1/integrations/:id", (who, id) =>
        integrations.disconnect("company", who, id),
      ),
      userRoute("GET", "/v1/me/integrations", (who) => integrations.list("me", who)),
      userRoute("POST", "/v1/me/integrations/:id/connect", (who, id) =>
        integrations.connect("me", who, id),
      ),
      userRoute("DELETE", "/v1/me/integrations/:id", (who, id) =>
        integrations.disconnect("me", who, id),
      ),
    );
  }

  if (slow && voice) {
    const of = ({ identity }: Caller) => slow.storage.forVoice(identity);
    routes.push(
      userRoute(
        "GET",
        "/v1/me/voiceprint",
        async (who) => {
          const found = await of(who).status();
          const consent_at = found?.consent_at.toISOString() ?? null;
          const delete_after = found?.delete_after.toISOString() ?? null;
          return { body: { enrolled: found !== null, consent_at, delete_after } };
        },
        true,
      ),
      {
        method: "POST",
        pattern: "/v1/me/voiceprint",
        handle: async (request, _id, body) => {
          const caller = await identify(request, undefined, true);
          if (typeof caller === "number") return fail(caller);
          if (!validateVoiceprintEnrolRequest(body)) return fail(422);
          const { consent_text_version } = body as VoiceprintEnrolRequest;
          if (consent_text_version !== VOICE_CONSENT_VERSION)
            return Response.json(OLD_CONSENT, { status: 422 });
          const { identity, account } = caller;
          const session = await sessions.createEnrolment(identity, account);
          if (!session) return fail(429);
          const stream_url = streamUrl(request, session.id);
          if (!stream_url) return fail(400);
          await of(caller).consent(consent_text_version);
          const { user_id, company_id } = identity;
          log("session_created", { session_id: session.id, user_id, company_id });
          return Response.json({ session_id: session.id, stream_url });
        },
      },
      userRoute(
        "DELETE",
        "/v1/me/voiceprint",
        async (who) => {
          sessions.discardEnrolments(who.identity.company_id, who.identity.user_id);
          await of(who).forget();
          return { status: 204 };
        },
        true,
      ),
    );
  }

  if (slow && options.limiter) {
    const rooms = roomRoutes(
      slow.storage,
      signingKey,
      region,
      options.limiter,
      (company_id, device_id) => sessions.revoke(company_id, device_id),
    );
    routes.push(
      userRoute("POST", "/v1/rooms", (who, _id, body) => rooms.create(who, body)),
      userRoute("GET", "/v1/rooms", (who) => rooms.list(who)),
      userRoute("PATCH", "/v1/rooms/:id", (who, id, body) => rooms.update(who, id, body)),
      userRoute("POST", "/v1/devices/room/pair", (who, _id, body) => rooms.pair(who, body)),
      userRoute("DELETE", "/v1/devices/:id", (who, id) => rooms.revoke(who, id)),
      {
        // No bearer token: the serial and secret in the body are what is checked.
        method: "POST",
        pattern: "/v1/devices/room/token",
        handle: async (_request, _id, body, _query, ip) => {
          const result = await rooms.token(body, ip);
          if (result === 429) return Response.json(RATE_LIMITED, { status: 429 });
          if (typeof result === "number") return fail(result);
          return Response.json(result, { headers: { "cache-control": "no-store" } });
        },
      },
    );
  }

  if (slow) {
    routes.push({
      // `:id` is the room's printed join code (D-053), which is never logged.
      method: "POST",
      pattern: "/v1/rooms/:id/join",
      handle: async (request, code, body) => {
        const caller = await identify(request);
        if (typeof caller === "number") return fail(caller);
        const { identity } = caller;
        if (body !== undefined && !validateRoomJoinRequest(body)) return fail(422);
        // Another company's code is as unknown as one nobody has.
        const room_id =
          code.length <= 64 && !code.includes("\0")
            ? await slow.storage.forRooms(identity).byJoinCode(code)
            : null;
        if (!room_id) return fail(404);
        const room = await sessions.roomMeeting(identity.company_id, room_id);
        if (!room) return Response.json(NO_ACTIVE_MEETING, { status: 409 });
        // D-067: the request is held until the room's button admits it.
        const waitMs = options.joinWaitMs ?? JOIN_WAIT_MS;
        const answer = await room.door.ask(identity.user_id, waitMs, request.signal);
        if (answer === "busy") return Response.json(RATE_LIMITED, { status: 429 });
        if (room.ended) return Response.json(NO_ACTIVE_MEETING, { status: 409 });
        if (answer !== "admitted") return Response.json(NOT_ADMITTED, { status: 403 });
        // The account may have been closed while it waited.
        const still = await identify(request);
        if (typeof still === "number") return fail(still);
        const session = await sessions.create(identity, still.account, room);
        if (!session) return fail(429);
        const stream_url = streamUrl(request, session.id);
        if (!stream_url) return fail(400);
        const { user_id, company_id } = identity;
        log("session_created", { session_id: session.id, user_id, company_id });
        const { meetingId: meeting_id, profile } = room;
        return Response.json({ session_id: session.id, stream_url, meeting_id, profile });
      },
    });
  }

  /**
   * The web app lives on another origin: it may call its own routes (webAppPath). Another region's
   * web app may only start a sign-in (D-095).
   */
  function cors(request: Request, path: string): Record<string, string> {
    if (!options.signIn) return {};
    const { url, otherOrigins } = options.signIn;
    const origin = request.headers.get("origin");
    const own = webAppPath(path) ? webAppCors(url, origin) : {};
    if (own.vary) return request.method === "OPTIONS" ? { ...own, ...PREFLIGHT } : own;
    if (!otherOrigins) return {};
    const asked = request.headers.get("access-control-request-method");
    return otherRegionCors(otherOrigins, origin, path, request.method, asked);
  }

  async function respond(
    request: Request,
    path: string,
    query: URLSearchParams,
    ip: string,
  ): Promise<Response> {
    const started = performance.now();
    const found = match(routes, request.method, path);
    const route = found?.route.pattern;
    let response: Response;
    try {
      if (!found) response = fail(404);
      else {
        const sends = ["POST", "PATCH", "PUT"].includes(request.method) || found.route.reads;
        const read = sends ? await readBody(request, found.route.raw) : { body: undefined };
        if ("status" in read) {
          log("http_error", {
            status: read.status,
            code: "bad_body",
            route: route ?? "unknown",
          });
          response = fail(read.status);
        } else {
          const id = safeDecode(found.id);
          response = await found.route.handle(request, id, read.body, query, ip);
        }
      }
    } catch (error) {
      if (error instanceof WrongRegion) response = Response.json(WRONG_REGION, { status: 403 });
      else {
        log("http_error", { status: 500, code: errorCode(error), route: route ?? "unknown" });
        response = fail(500);
      }
    }
    // Health checks arrive every few seconds.
    if (route !== "/v1/health" || response.status !== 200) {
      log("http", {
        method: request.method,
        route: route ?? "unknown",
        status: response.status,
        ms: Math.round(performance.now() - started),
      });
    }
    return response;
  }

  function serve(hostname: string, port: number) {
    return Bun.serve<SocketData>({
      hostname,
      port,
      ...(options.tls ? { tls: options.tls } : {}),
      development: false,
      idleTimeout: HTTP_IDLE_SECONDS,
      maxRequestBodySize: HARD_BODY_BYTES,
      async fetch(request, server) {
        const { path, query } = target(request.url);
        if (!request.headers.has("upgrade")) {
          // Behind the load balancer the last address of the list is the one it saw.
          const forwarded = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
          const ip = forwarded || server.requestIP(request)?.address || "unknown";
          const allowed = cors(request, path);
          if (request.method === "OPTIONS" && allowed.vary)
            return new Response(null, { status: 204, headers: allowed });
          const response = await respond(request, path, query, ip);
          for (const [name, value] of Object.entries(allowed)) response.headers.set(name, value);
          return response;
        }
        if (path !== "/v1/stream") return refuse(404);
        const { authorization, reply } = socketCredentials(request.headers);
        let found: Awaited<ReturnType<typeof findSession>>;
        try {
          found = await findSession(request, query.get("session") ?? "", authorization);
        } catch (error) {
          if (!(error instanceof WrongRegion)) throw error;
          log("http_error", { status: 403, code: error.code, route: "/v1/stream" });
          return Response.json(WRONG_REGION, { status: 403, headers: { connection: "close" } });
        }
        if (typeof found === "number") return refuse(found);
        const { session, account } = found;
        if (typeof session === "number") return refuse(session);
        if (session.stoppedAt !== null) return refuse(409);
        if (account) session.person = account;
        const data = { session };
        const upgraded = server.upgrade(request, { data, ...(reply ? { headers: reply } : {}) });
        return upgraded ? undefined : refuse(400);
      },
      // Bun's default would print the error, with its message and source lines.
      error(error) {
        log("http_error", { status: 500, code: errorCode(error), route: "unknown" });
        return fail(500);
      },
      websocket: {
        perMessageDeflate: false,
        // A larger message closes the socket (the client sees 1009).
        maxPayloadLength: MAX_SOCKET_MESSAGE_BYTES,
        open(socket) {
          socket.data.connection = sessions.attach(socket.data.session, socket);
          log("socket_opened", { session_id: socket.data.session.id });
        },
        message(socket, data) {
          socket.data.connection?.receive(data);
        },
        close(socket, code) {
          socket.data.connection?.closed(code);
        },
      },
    });
  }

  let server: ReturnType<typeof serve> | undefined;
  let sweeper: ReturnType<typeof setInterval> | undefined;

  return {
    sessions,
    subscribed,
    recheck,
    /** Resolves once the sign-in links asked for so far are sent. */
    signInSettled: async () => {
      await Promise.all([signIn?.settled(), sso?.settled()]);
    },
    /** Resolves once the glossary extractions started so far are done. */
    integrationsSettled: () => integrations?.settled() ?? Promise.resolve(),
    /** Returns the port, which differs from the one asked for when that was 0. */
    listen(hostname: string, port: number): number {
      server = serve(hostname, port);
      sweeper = setInterval(() => {
        sessions.sweep();
        void recheck();
      }, SESSION_SWEEP_MS);
      return server.port as number;
    },
    /** Closes every socket and connection at once. */
    async close(): Promise<void> {
      clearInterval(sweeper);
      await sessions.close();
      await server?.stop(true);
    },
  };
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
