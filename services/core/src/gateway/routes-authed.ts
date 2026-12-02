// Authenticated member, admin, integration, voice, and room routes (AGENTS.md 13.5).
import {
  type VoiceprintEnrolRequest,
  validateRoomJoinRequest,
  validateVoiceprintEnrolRequest,
} from "@ignis/contracts";
import type { PragmaticEntry } from "../intelligence/pragmatics.ts";
import { errorCode } from "../log.ts";
import { NEXT_MEETING_MS, nextMeetingStart, readCalendars } from "../memory/meeting.ts";
import { VOICE_CONSENT_VERSION, type Voice } from "../voice/index.ts";
import { auditRoutes } from "./audit.ts";
import type { Caller } from "./auth.ts";
import { companyRoutes, type Reply } from "./company.ts";
import { dataRoutes } from "./data.ts";
import { JOIN_WAIT_MS } from "./door.ts";
import {
  empty,
  fail,
  GUESTS_ONLY,
  type IdentifyFn,
  type IdentifyOwnerFn,
  NO_ACTIVE_MEETING,
  NOT_ADMITTED,
  OLD_CONSENT,
  RATE_LIMITED,
  type Route,
} from "./http-helpers.ts";
import { insightRoutes } from "./insights.ts";
import { integrationRoutes } from "./integrations.ts";
import { LINE_READS_PER_WINDOW, meRoutes } from "./me.ts";
import { memoryRateLimiter, rateKey } from "./ratelimit.ts";
import { roomRoutes } from "./rooms.ts";
import type { GatewayOptions } from "./server.ts";
import type { Sessions } from "./sessions.ts";
import { MAX_CSV_BYTES, termRoutes } from "./terms.ts";
import { transcriptRoutes } from "./transcript.ts";

const MAX_WEBHOOK_BYTES = 64 * 1024;
const SIGNATURE_HEADER = "x-nango-hmac-sha256";

export interface AuthedRoutesDeps {
  options: GatewayOptions;
  sessions: Sessions;
  voice: Voice | undefined;
  pragmatics: readonly PragmaticEntry[];
  identify: IdentifyFn;
  identifyOwner: IdentifyOwnerFn;
  streamUrl: (request: Request, sessionId: string) => string | null;
  userRoute: (
    method: Route["method"],
    pattern: string,
    run: (caller: Caller, id: string, body: unknown, query: URLSearchParams) => Promise<Reply>,
    guests?: boolean | "own_data",
  ) => Route;
}

/** Builds authenticated `/v1/me`, `/v1/company`, `/v1/integrations`, voice, and room routes. */
export function buildAuthedRoutes(deps: AuthedRoutesDeps): {
  routes: Route[];
  integrationsSettled: () => Promise<void>;
} {
  const { options, sessions, voice, pragmatics, identify, identifyOwner, streamUrl, userRoute } =
    deps;
  const { signingKey, region, log, slow } = options;
  const routes: Route[] = [];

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

  return {
    routes,
    integrationsSettled: () => integrations?.settled() ?? Promise.resolve(),
  };
}
