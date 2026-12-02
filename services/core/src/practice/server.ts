// The practice service (AGENTS.md 7.11, 10.10, D-021): the stream socket of practice sessions,
// with the framing and envelope of 13.1. Microphone audio goes to the recogniser and the turn
// detector and is never kept; development mode is off and failures are logged by code only.
import { type DevSayRequest, validateDevSayRequest } from "@ignis/contracts";
import { authenticate, type Caller, socketCredentials } from "../gateway/auth.ts";
import { SESSION_SWEEP_MS } from "../gateway/sessions.ts";
import { errorCode } from "../log.ts";
import { WrongRegion } from "../region.ts";
import { PracticeConnection, type PracticeServerOptions, type SocketData } from "./connection.ts";
import { HARD_STOP_MS } from "./loop.ts";
import { PRACTICE_STREAM_PATH } from "./registry.ts";
import { MAX_SESSIONS } from "./voice.ts";

export type { PracticeServerOptions };

const MAX_SOCKET_MESSAGE_BYTES = 8 * 1024;
const MAX_BODY_BYTES = 16 * 1024;

const status = (code: number) => new Response(null, { status: code });

/** Creates the HTTP and WebSocket practice server for live voice role-play sessions. */
export function createPracticeServer(options: PracticeServerOptions) {
  const { env, signingKey, sessions, log, revocation } = options;
  const live = new Map<string, PracticeConnection>();
  const { maxSessions = MAX_SESSIONS } = options;
  /** Admitted, and their socket not open yet. */
  const opening = new Set<string>();
  const full = (sessionId: string) =>
    !live.has(sessionId) &&
    [...live.values()].filter((connection) => !connection.over).length + opening.size >=
      maxSessions;
  // The targets Ignis said, per session, so that a reconnect to this task still knows them.
  const prompted = new Map<string, Set<string>>();
  const promptedIn = (sessionId: string) => {
    let words = prompted.get(sessionId);
    if (!words) {
      words = new Set();
      prompted.set(sessionId, words);
      // No practice lasts longer, whether or not anybody ends it.
      setTimeout(() => prompted.delete(sessionId), HARD_STOP_MS).unref();
    }
    return words;
  };

  /** The session, for its owner only: 404 outside the company, 403 for a colleague. */
  async function find(
    request: Request,
    sessionId: string,
    header = request.headers.get("authorization"),
  ): Promise<Caller | number> {
    let caller: Caller | null;
    try {
      caller = await authenticate(
        header,
        signingKey,
        options.region,
        env,
        options.people,
        false,
        revocation,
      );
    } catch (error) {
      if (error instanceof WrongRegion) throw error;
      log("auth_unavailable", { code: errorCode(error) });
      return 503;
    }
    if (!caller) return 401;
    const owner = await sessions.find(sessionId);
    if (!owner || owner.company_id !== caller.identity.company_id) return 404;
    return owner.user_id === caller.identity.user_id ? caller : 403;
  }

  async function say(request: Request, sessionId: string): Promise<Response> {
    const caller = await find(request, sessionId);
    if (typeof caller === "number") return status(caller);
    const { identity } = caller;
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return status(413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return status(400);
    }
    if (!validateDevSayRequest(body)) return status(422);
    const { text, speaker_user_id, source } = body as DevSayRequest;
    if (source !== "mic" || speaker_user_id !== identity.user_id) return status(409);
    return status(live.get(sessionId)?.say(text) ? 204 : 409);
  }

  async function handle(request: Request, server: Bun.Server<SocketData>) {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/v1/health") return status(200);
    const dev = /^\/v1\/dev\/sessions\/([0-9a-f-]+)\/say$/i.exec(url.pathname);
    if (env === "dev" && dev?.[1] && request.method === "POST") return say(request, dev[1]);
    if (url.pathname !== PRACTICE_STREAM_PATH || !request.headers.has("upgrade"))
      return status(404);
    const sessionId = url.searchParams.get("session") ?? "";
    const { authorization, reply } = socketCredentials(request.headers);
    const caller = await find(request, sessionId, authorization);
    if (typeof caller === "number") return status(caller);
    await sessions.connected(sessionId);
    // A reconnect replaces its own socket, so it is never refused. No await up to the upgrade.
    if (full(sessionId)) {
      log("practice_full", { session_id: sessionId, status: 503 });
      return status(503);
    }
    if (!live.has(sessionId)) opening.add(sessionId);
    const data = { caller, sessionId };
    if (server.upgrade(request, { data, ...(reply ? { headers: reply } : {}) })) return undefined;
    opening.delete(sessionId);
    return status(400);
  }

  let server: Bun.Server<SocketData> | undefined;
  let sweeper: ReturnType<typeof setInterval> | undefined;

  /** Ends the practice of a person who was deactivated, as the gateway does their sessions. */
  async function recheck(): Promise<void> {
    for (const connection of [...live.values()]) {
      try {
        const account = await options.people({ ...connection.identity, role: "member" });
        if (account?.status !== "active") await connection.expire();
      } catch (error) {
        log("auth_unavailable", { code: errorCode(error) });
      }
    }
  }

  const failed = (error: unknown) => log("subscribe_failed", { code: errorCode(error) });
  // A session ended elsewhere: HTTP stop, or a newer practice of the same person.
  sessions
    .onEnded((sessionId) => {
      prompted.delete(sessionId);
      live
        .get(sessionId)
        ?.finish()
        .catch((error) => log("socket_error", { session_id: sessionId, code: errorCode(error) }));
    })
    .catch(failed);
  // The slow path's events, to that person's practice sockets (13.2).
  options.queue
    ?.subscribe((notification) => {
      for (const connection of live.values())
        if (
          connection.identity.company_id === notification.company_id &&
          connection.identity.user_id === notification.user_id
        )
          connection.notify(notification);
    })
    .catch(failed);

  return {
    recheck,
    /** Returns the port, which differs from the one asked for when that was 0. */
    listen(hostname: string, port: number): number {
      server = Bun.serve<SocketData>({
        hostname,
        port,
        development: false,
        maxRequestBodySize: 1024 * 1024,
        fetch: (request, instance) =>
          handle(request, instance).catch((error) => {
            if (error instanceof WrongRegion) {
              log("http_error", { status: 403, code: error.code });
              const body = {
                code: error.code,
                message: "this company is served in another region",
              };
              return Response.json(body, { status: 403 });
            }
            log("http_error", { status: 500, code: errorCode(error) });
            return status(500);
          }),
        error(error) {
          log("http_error", { status: 500, code: errorCode(error) });
          return status(500);
        },
        websocket: {
          perMessageDeflate: false,
          maxPayloadLength: MAX_SOCKET_MESSAGE_BYTES,
          open(socket) {
            const { caller, sessionId } = socket.data;
            // One socket per session: a new one replaces the old one.
            live.get(sessionId)?.replace();
            const words = promptedIn(sessionId);
            socket.data.connection = new PracticeConnection(
              options,
              caller,
              sessionId,
              socket,
              words,
            );
            live.set(sessionId, socket.data.connection);
            opening.delete(sessionId);
            log("socket_opened", { session_id: sessionId });
          },
          message(socket, data) {
            socket.data.connection?.receive(data);
          },
          close(socket, code) {
            const { connection, sessionId } = socket.data;
            connection?.close();
            if (live.get(sessionId) === connection) live.delete(sessionId);
            log("socket_closed", { session_id: sessionId, code: String(code) });
          },
        },
      });
      sweeper = setInterval(() => void recheck(), SESSION_SWEEP_MS);
      return server.port as number;
    },
    async close(): Promise<void> {
      clearInterval(sweeper);
      for (const connection of live.values()) connection.close();
      live.clear();
      await server?.stop(true);
    },
  };
}
