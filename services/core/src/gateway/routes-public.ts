// Public, session lifecycle, dev, auth, and SSO routes for the HTTP gateway (AGENTS.md 13.5).
import { createHash, timingSafeEqual } from "node:crypto";
import {
  type DevSayRequest,
  validateDevSayRequest,
  validatePracticeStartRequest,
} from "@ignis/contracts";
import type { Identity } from "../auth.ts";
import { devId } from "../dev/ids.ts";
import { IDENTITY_SIGNATURE_HEADER } from "../integrations/identity.ts";
import { errorCode } from "../log.ts";
import { PRACTICE_STREAM_PATH } from "../practice/registry.ts";
import { type Caller, deviceBearer, sessionToken } from "./auth.ts";
import type { Reply } from "./company.ts";
import { devLanguage } from "./devlanguage.ts";
import {
  empty,
  fail,
  HOST_HEADER,
  type IdentifyFn,
  RATE_LIMITED,
  type Route,
  SSO_NOT_CONFIGURED,
  SSO_REQUIRED,
} from "./http-helpers.ts";
import { newId } from "./ids.ts";
import { memoryRateLimiter, rateKey } from "./ratelimit.ts";
import type { TokenRevocation } from "./revocation.ts";
import type { GatewayOptions } from "./server.ts";
import type { Session, Sessions } from "./sessions.ts";
import { signInRoutes } from "./signin.ts";
import { ssoRoutes } from "./sso.ts";

/** A directory user's event carries every attribute its provider has. */
const MAX_IDENTITY_WEBHOOK_BYTES = 256 * 1024;

export interface PublicRoutesDeps {
  options: GatewayOptions;
  sessions: Sessions;
  revocation: TokenRevocation;
  identify: IdentifyFn;
  findSession: (
    request: Request,
    id: string,
  ) => Promise<
    { session: Session | 403 | 404; identity: Identity; account: Caller["account"] | null } | number
  >;
  streamBase: (request: Request) => string | null;
  streamUrl: (request: Request, sessionId: string) => string | null;
  startRoom: (request: Request, body: unknown) => Promise<Response>;
  userRoute: (
    method: Route["method"],
    pattern: string,
    run: (caller: Caller, id: string, body: unknown, query: URLSearchParams) => Promise<Reply>,
    guests?: boolean | "own_data",
  ) => Route;
}

/** Builds health, session, practice, dev, auth, and SSO routes plus their settlement waiter. */
export function buildPublicRoutes(deps: PublicRoutesDeps): {
  routes: Route[];
  signInSettled: () => Promise<void>;
} {
  const { options, sessions, revocation, identify, findSession, streamBase, streamUrl, startRoom } =
    deps;
  const { env, signingKey, region, dependencies, log, slow, userRoute } = {
    ...options,
    userRoute: deps.userRoute,
  };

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
          if (!owner || owner.company_id !== identity.company_id) return fail(404);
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

  return {
    routes,
    signInSettled: async () => {
      await Promise.all([signIn?.settled(), sso?.settled()]);
    },
  };
}
