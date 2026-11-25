// HTTP API and socket upgrade (AGENTS.md 13.1, 13.5). Fastify's own logger stays off: it would
// log raw URLs and error messages, which can quote what a client sent.
import { STATUS_CODES } from "node:http";
import type { Duplex } from "node:stream";
import { type DevSayRequest, type ErrorBody, validateDevSayRequest } from "@ignis/contracts";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { WebSocketServer } from "ws";
import type { AsrAdapter } from "../asr/types.ts";
import { bearer, type Identity } from "../auth.ts";
import type { IgnisEnv } from "../config.ts";
import { errorCode, type Log } from "../log.ts";
import type { Dependencies } from "../storage/ready.ts";
import { Sessions } from "./sessions.ts";

const MAX_BODY_BYTES = 16 * 1024;
/** A 20 ms Opus packet and a client message are both far smaller than this. */
const MAX_SOCKET_MESSAGE_BYTES = 8 * 1024;

export interface GatewayOptions {
  env: IgnisEnv;
  signingKey: string;
  dependencies: Pick<Dependencies, "check">;
  asr: AsrAdapter;
  log: Log;
}

const BAD_REQUEST: ErrorBody = { code: "bad_request", message: "the request is not valid" };
const ERRORS: Record<number, ErrorBody> = {
  400: BAD_REQUEST,
  401: { code: "unauthorized", message: "a valid bearer token is required" },
  403: { code: "forbidden", message: "not your session" },
  404: { code: "not_found", message: "not found" },
  409: { code: "conflict", message: "the session is not in a state that allows this" },
  422: { code: "invalid_body", message: "the body does not match the contract" },
  500: { code: "internal", message: "internal error" },
  503: { code: "not_ready", message: "a dependency is not reachable" },
};
const errorBody = (status: number): ErrorBody => ERRORS[status] ?? BAD_REQUEST;

const HOST_HEADER = /^([A-Za-z0-9.-]+|\[[0-9a-fA-F:]+\])(:\d{1,5})?$/;

function refuse(socket: Duplex, status: number): void {
  const body = JSON.stringify(errorBody(status));
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nContent-Type: application/json\r\n` +
      `Content-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
  );
}

export function createGateway(options: GatewayOptions) {
  const { env, signingKey, dependencies, log } = options;
  const sessions = new Sessions(options.asr, log);
  const app = Fastify({ logger: false, bodyLimit: MAX_BODY_BYTES, forceCloseConnections: true });

  const fail = (reply: FastifyReply, status: number) => reply.code(status).send(errorBody(status));

  // An empty body is allowed even when the client declares JSON.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => {
    if (body === "") return done(null, undefined);
    try {
      done(null, JSON.parse(body as string));
    } catch {
      // The parser's message quotes the input: it is replaced.
      done(Object.assign(new Error("invalid JSON"), { statusCode: 400 }), undefined);
    }
  });

  app.setErrorHandler((error, request, reply) => {
    const given = (error as { statusCode?: number }).statusCode ?? 500;
    const status = given >= 400 && given < 500 ? given : 500;
    log("http_error", {
      status,
      code: errorCode(error),
      route: request.routeOptions.url ?? "unknown",
    });
    return fail(reply, status);
  });
  app.setNotFoundHandler((_request, reply) => fail(reply, 404));
  app.addHook("onResponse", async (request, reply) => {
    const route = request.routeOptions.url;
    // Health checks arrive every few seconds.
    if (route === "/v1/health" && reply.statusCode === 200) return;
    log("http", {
      method: request.method,
      route: route ?? "unknown",
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
    });
  });

  // 13.5 defines no body for health, ready, stop or say: none is invented.
  app.get("/v1/health", async (_request, reply) => reply.code(200).send());
  app.get("/v1/ready", async (_request, reply) => {
    try {
      await dependencies.check();
    } catch (error) {
      log("not_ready", { code: errorCode(error) });
      return fail(reply, 503);
    }
    return reply.code(200).send();
  });

  const identify = (request: FastifyRequest, reply: FastifyReply): Identity | null => {
    const identity = bearer(request.headers.authorization, signingKey);
    if (!identity) fail(reply, 401);
    return identity;
  };

  app.post("/v1/sessions", async (request, reply) => {
    const identity = identify(request, reply);
    if (!identity) return reply;
    // The body is empty: mode and profile come in session.start.
    if (request.body !== undefined && JSON.stringify(request.body) !== "{}")
      return fail(reply, 422);
    const host = request.headers.host ?? "";
    if (!HOST_HEADER.test(host)) return fail(reply, 400);
    const session = sessions.create(identity);
    log("session_created", {
      session_id: session.id,
      user_id: identity.user_id,
      company_id: identity.company_id,
    });
    // Outside dev, TLS ends at the load balancer.
    const scheme = env === "dev" ? "ws" : "wss";
    const stream_url = `${scheme}://${host}/v1/stream?session=${session.id}`;
    return reply.code(200).send({ session_id: session.id, stream_url });
  });

  app.post<{ Params: { id: string } }>("/v1/sessions/:id/stop", async (request, reply) => {
    const identity = identify(request, reply);
    if (!identity) return reply;
    const session = sessions.find(request.params.id, identity);
    if (typeof session === "number") return fail(reply, session);
    sessions.stop(session);
    log("session_stopped", { session_id: session.id });
    return reply.code(204).send();
  });

  if (env === "dev") {
    app.post<{ Params: { id: string } }>("/v1/dev/sessions/:id/say", async (request, reply) => {
      const identity = identify(request, reply);
      if (!identity) return reply;
      const session = sessions.find(request.params.id, identity);
      if (typeof session === "number") return fail(reply, session);
      if (!validateDevSayRequest(request.body)) return fail(reply, 422);
      const { text, speaker_user_id, source } = request.body as DevSayRequest;
      const stream = session.connection?.fakeStream(source);
      if (!stream) return fail(reply, 409);
      // A line goes to its speaker's own socket only. Someone else's sentence has no socket here.
      if (speaker_user_id === session.userId) stream.inject(text);
      return reply.code(204).send();
    });
  }

  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: MAX_SOCKET_MESSAGE_BYTES,
  });

  app.server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    const url = URL.parse(request.url ?? "", "http://gateway");
    if (url?.pathname !== "/v1/stream") return refuse(socket, 404);
    const identity = bearer(request.headers.authorization, signingKey);
    if (!identity) return refuse(socket, 401);
    const session = sessions.find(url.searchParams.get("session") ?? "", identity);
    if (typeof session === "number") return refuse(socket, session);
    if (session.stopped) return refuse(socket, 409);
    wss.handleUpgrade(request, socket, head, (ws) => {
      // Listeners are attached synchronously: nothing the client sends is queued.
      sessions.attach(session, ws);
      log("socket_opened", { session_id: session.id });
    });
  });

  app.addHook("preClose", async () => {
    for (const client of wss.clients) client.terminate();
  });

  return { app, sessions };
}
