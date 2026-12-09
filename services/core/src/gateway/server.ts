// HTTP API and socket upgrade (AGENTS.md 13.1, 13.5) on Bun.serve. Nothing here may let Bun print
// a request or an error: development mode is off and every failure is logged by code only.
import { validateDeviceSessionRequest } from "@ignis/contracts";
import type { AsrAdapter } from "../asr/types.ts";
import type { DemoLoginConfig, IgnisEnv } from "../config.ts";
import type { CalendarPort } from "../integrations/calendar.ts";
import type { IdentityPort } from "../integrations/identity.ts";
import type { ObjectStore } from "../integrations/objects.ts";
import { DEFAULT_SETTINGS, DEV_USED_AS_IS, type DecisionSettings } from "../intelligence/index.ts";
import type { PragmaticEntry } from "../intelligence/pragmatics.ts";
import { errorCode, type Log } from "../log.ts";
import type { PackStore } from "../memory/packstore.ts";
import { FakeModel } from "../models/fake.ts";
import type { ModelPort } from "../models/types.ts";
import type { PracticeSessions } from "../practice/registry.ts";
import { approvedCatalogue } from "../pragmatics.ts";
import { WrongRegion } from "../region.ts";
import type { Dependencies } from "../storage/ready.ts";
import type { AskedWordAudio } from "../tts/cache.ts";
import { createVoice, type VoiceOptions } from "../voice/index.ts";
import {
  authenticate,
  authenticateClosed,
  type Caller,
  deviceBearer,
  type People,
  socketCredentials,
} from "./auth.ts";
import { type ClusterTransport, GatewayCluster } from "./cluster.ts";
import { createFastLog, type FastLog } from "./fastlog.ts";
import {
  fail,
  HOST_HEADER,
  makeUserRoute,
  match,
  readBody,
  refuse,
  type SocketData,
  safeDecode,
  streamScheme,
  target,
  WRONG_REGION,
} from "./http-helpers.ts";
import { newId } from "./ids.ts";
import type { IntegrationOptions } from "./integrations.ts";
import { Meetings } from "./meetings.ts";
import { createPlanner } from "./planner.ts";
import type { RateLimiter } from "./ratelimit.ts";
import type { SlowPathDeps } from "./record.ts";
import { memoryTokenRevocation, type TokenRevocation } from "./revocation.ts";
import { RoomMeeting } from "./room.ts";
import { deviceInRegion } from "./rooms.ts";
import { buildAuthedRoutes } from "./routes-authed.ts";
import { buildPublicRoutes } from "./routes-public.ts";
import { SESSION_SWEEP_MS, type SessionLimits, Sessions } from "./sessions.ts";
import {
  otherRegionCors,
  PREFLIGHT,
  type SignInOptions,
  webAppCors,
  webAppPath,
} from "./signin.ts";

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

/** Creates the Ignis gateway HTTP and WebSocket server from injected ports and repositories. */
export function createGateway(options: GatewayOptions) {
  const { env, signingKey, region, log, asr, now, systemAsr, limits, slow, people } = options;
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

  const revocation = options.revocation ?? memoryTokenRevocation();
  const devices = slow?.storage.devices;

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

  function streamBase(request: Request): string | null {
    if (apiSockets) return apiSockets;
    const host = request.headers.get("host") ?? "";
    if (!HOST_HEADER.test(host)) return null;
    // TLS, where there is any, ends at the load balancer.
    return `${streamScheme(request.headers.get("x-forwarded-proto"), env)}://${host}`;
  }

  function streamUrl(request: Request, session_id: string): string | null {
    const base = apiSockets ?? streamBase(request);
    if (!base) return null;
    const withTls =
      !apiSockets && options.tls && !request.headers.get("x-forwarded-proto")
        ? base.replace(/^ws:/, "wss:")
        : base;
    return `${withTls}/v1/stream?session=${session_id}`;
  }

  async function startRoom(request: Request, body: unknown): Promise<Response> {
    const device = await identifyDevice(request);
    if (typeof device === "number") return fail(device);
    if (!validateDeviceSessionRequest(body)) return fail(422);
    const session_id = newId("ses");
    const meeting_id = newId("mtg");
    const stream_url = streamUrl(request, session_id);
    if (!stream_url || !devices) return fail(400);
    const settings = await devices.startSession(device.token, session_id, meeting_id, "en__pt-BR");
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

  async function recheck(): Promise<void> {
    for (const who of sessions.connected()) {
      try {
        const account = await people({ ...who, role: "member" });
        if (account?.status !== "active") sessions.revoke(who.company_id, who.user_id);
      } catch (error) {
        log("auth_unavailable", { code: errorCode(error) });
      }
    }
    for (const { company_id, device_id } of sessions.roomDevices()) {
      try {
        if (devices && !(await devices.active(device_id))) sessions.revoke(company_id, device_id);
      } catch (error) {
        log("auth_unavailable", { code: errorCode(error) });
      }
    }
  }

  const userRoute = makeUserRoute(identify, identifyOwner);
  const pub = buildPublicRoutes({
    options,
    sessions,
    revocation,
    identify,
    findSession,
    streamBase,
    streamUrl,
    startRoom,
    userRoute,
  });
  const authed = buildAuthedRoutes({
    options,
    sessions,
    voice,
    pragmatics,
    identify,
    identifyOwner,
    streamUrl,
    userRoute,
  });
  const routes = [...pub.routes, ...authed.routes];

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
          log("http_error", { status: read.status, code: "bad_body", route: route ?? "unknown" });
          response = fail(read.status);
        } else {
          response = await found.route.handle(request, safeDecode(found.id), read.body, query, ip);
        }
      }
    } catch (error) {
      if (error instanceof WrongRegion) response = Response.json(WRONG_REGION, { status: 403 });
      else {
        log("http_error", { status: 500, code: errorCode(error), route: route ?? "unknown" });
        response = fail(500);
      }
    }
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
        const upgraded = server.upgrade(request, {
          data: { session },
          ...(reply ? { headers: reply } : {}),
        });
        return upgraded ? undefined : refuse(400);
      },
      // Bun's default would print the error, with its message and source lines.
      error(error) {
        log("http_error", { status: 500, code: errorCode(error), route: "unknown" });
        return fail(500);
      },
      websocket: {
        perMessageDeflate: false,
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
    signInSettled: pub.signInSettled,
    integrationsSettled: authed.integrationsSettled,
    listen(hostname: string, port: number): number {
      server = serve(hostname, port);
      sweeper = setInterval(() => {
        sessions.sweep();
        void recheck();
      }, SESSION_SWEEP_MS);
      return server.port as number;
    },
    async close(): Promise<void> {
      clearInterval(sweeper);
      await sessions.close();
      await server?.stop(true);
    },
  };
}
