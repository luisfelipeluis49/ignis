// SSO and SCIM (D-029, D-077): the two sign-in requests without a bearer token, the admin's
// routes and the identity service's webhook. Enterprise only. Nothing here logs an address, a
// code, a state, a link or a body.
//
// D-081: `start` makes a state, which goes into redirect_url, and a flow secret, which only the
// caller gets. The exchange needs both, once, within ten minutes, for the same organization: a
// callback opened in a browser that did not start the sign-in is refused. The sign-in is spent
// before the service is asked, so no failure after that leaves it usable.
//
// D-082: each sign-in is told to the person by email.

import { randomBytes } from "node:crypto";
import {
  type CompanySsoUpdateRequest,
  type SsoExchangeRequest,
  type SsoStartRequest,
  validateCompanySsoUpdateRequest,
  validateSsoExchangeRequest,
  validateSsoPortalLinkRequest,
  validateSsoStartRequest,
} from "@ignis/contracts";
import type { IgnisEnv } from "../config.ts";
import { type EmailPort, ssoSignInEmail } from "../integrations/email.ts";
import { address, IdentityError, type IdentityPort } from "../integrations/identity.ts";
import { errorCode, type Log } from "../log.ts";
import { WrongRegion } from "../region.ts";
import type { Scope, Storage } from "../storage/index.ts";
import { type Caller, sessionToken } from "./auth.ts";
import { adminOnly, type Reply } from "./company.ts";
import { type RateLimiter, rateKey } from "./ratelimit.ts";

/** Per window of RATE_WINDOW_SECONDS. Provisional. */
export const SSO_PER_IP = 30;
export const SSO_EXCHANGES_PER_CODE = 5;

const MAX_CODE = 512;

export interface SsoOptions {
  /** Null: there is no identity service. */
  identity: IdentityPort | null;
  /** The web app's sign-in address (IGNIS_SIGN_IN_URL), where the service sends the browser. */
  url: string;
  /** Null: there is no sender, and the notice of a sign-in is only logged as not sent. */
  email: EmailPort | null;
  limiter: RateLimiter;
  signingKey: string;
  /** The deployment's region (D-099). */
  region: string;
  env: IgnisEnv;
  /** A person may no longer act: whatever they have open ends. */
  ended(company_id: string, user_id: string): Promise<void>;
  log: Log;
}

const NOT_CONFIGURED = { code: "sso_not_configured", message: "single sign-on is not set up" };
const ENTERPRISE_ONLY: Reply = {
  status: 403,
  code: "enterprise_only",
  message: "single sign-on needs the Enterprise plan",
};

export function ssoRoutes(storage: Storage, options: SsoOptions) {
  const { identity, url, limiter, signingKey, region, env, log } = options;
  const sending = new Set<Promise<void>>();
  const random = () => randomBytes(32).toString("base64url");
  const ids = ({ company_id, user_id }: Scope) => ({ company_id, user_id });

  /** To the account's own address, never the one the identity provider reports. */
  async function tell(person: Scope, at: Date): Promise<void> {
    if (!options.email) return log("sso_notice_failed", { code: "no_sender", ...ids(person) });
    const account = await storage.forCompany(person).account();
    if (!account) return;
    await options.email.send(ssoSignInEmail(account.email, account.native_language, at));
  }

  /** Not awaited: mail neither fails nor delays a sign-in. */
  function notify(person: Scope): void {
    const work: Promise<void> = tell(person, new Date())
      // The code only: a message may quote the address.
      .catch((error) => log("sso_notice_failed", { code: errorCode(error), ...ids(person) }))
      .finally(() => sending.delete(work));
    sending.add(work);
  }

  const take = (kind: string, value: string, max: number) =>
    limiter.take(rateKey(signingKey, kind, value), max);

  /** An admin of an Enterprise company; the identity service's failures become a reply. */
  const asAdmin = (caller: Caller, work: () => Promise<Reply>) =>
    adminOnly(caller, async () => {
      const { plan } = await storage.forCompany(caller.identity).company();
      if (plan !== "enterprise") return ENTERPRISE_ONLY;
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof IdentityError)) throw error;
        log("sso_failed", { code: error.code, company_id: caller.identity.company_id });
        const message = "the identity service did not answer as expected";
        return { status: 502, code: "integration_failed", message };
      }
    });

  return {
    /** The reply of POST /auth/sso/start, or the status that refuses. */
    async start(body: unknown, ip: string) {
      if (!validateSsoStartRequest(body)) return 422;
      const email = address((body as SsoStartRequest).email);
      if (!email) return 422;
      if (!(await take("sso-start-ip", ip, SSO_PER_IP))) return 429;
      if (!identity || !url) return 404;
      const organization_id = await storage.sso.organizationFor(email, region);
      if (!organization_id) return 404;
      const state = random();
      const flow_secret = random();
      await storage.sso.beginFlow(organization_id, state, flow_secret);
      const redirect_url = identity.authorizationUrl({ organization_id, redirect: url, state });
      return { redirect_url, flow_secret };
    },

    /** A session token, as the magic-link exchange gives, or the status that refuses. */
    async exchange(body: unknown, ip: string) {
      if (!validateSsoExchangeRequest(body)) return 422;
      const { state, flow_secret, ...sent } = body as SsoExchangeRequest;
      const code = sent.code.trim();
      if (!code || code.length > MAX_CODE) return 401;
      if (!(await take("sso-exchange-ip", ip, SSO_PER_IP))) return 429;
      if (!(await take("sso-exchange-code", code, SSO_EXCHANGES_PER_CODE))) return 429;
      if (!identity) return 401;
      const organization = await storage.sso.takeFlow(state, flow_secret);
      if (!organization) {
        log("sso_refused", { code: "no_such_flow" });
        return 401;
      }
      let profile: Awaited<ReturnType<IdentityPort["exchange"]>>;
      try {
        profile = await identity.exchange(code);
      } catch (error) {
        if (!(error instanceof IdentityError)) throw error;
        log("sso_failed", { code: error.code });
        return 503;
      }
      if (!profile) return 401;
      if (profile.organization_id !== organization) {
        log("sso_refused", { code: "other_organization" });
        return 401;
      }
      const person = await storage.sso.person(profile.organization_id, profile.email);
      if (!person) {
        log("sso_refused", { code: "no_such_member" });
        return 401;
      }
      if ((await storage.forCompany(person).company()).region !== region) throw new WrongRegion();
      const token = sessionToken(person, signingKey, region, env);
      notify(person);
      return token;
    },

    /** Resolves once the notices of sign-ins so far are sent. */
    async settled(): Promise<void> {
      await Promise.all(sending);
    },

    read: (caller: Caller) =>
      asAdmin(caller, async () => ({ body: await storage.forSso(caller.identity).read() })),

    save: (caller: Caller, body: unknown) =>
      asAdmin(caller, async () => {
        if (!validateCompanySsoUpdateRequest(body)) return { status: 422 };
        const { required } = body as CompanySsoUpdateRequest;
        const repo = storage.forSso(caller.identity);
        // Not before it works: nobody has signed in that way yet.
        if (required && (await repo.read()).status !== "active")
          return { status: 409, ...NOT_CONFIGURED };
        return { body: await repo.setRequired(required) };
      }),

    portalLink: (caller: Caller, body: unknown) =>
      asAdmin(caller, async () => {
        if (!validateSsoPortalLinkRequest(body ?? {})) return { status: 422 };
        if (!identity) return { status: 503 };
        const repo = storage.forSso(caller.identity);
        const { status, domains } = await repo.read();
        // Without a verified domain nobody could sign in (D-047).
        if (!domains.length) return { status: 409, ...NOT_CONFIGURED };
        const organization = await identity.ensureOrganization(caller.identity.company_id, domains);
        await repo.setOrganization(organization);
        // The service takes one purpose per link: sign-on first, then the directory.
        const intent = status === "active" ? "dsync" : "sso";
        const link = await identity.portalLink(organization, intent);
        await repo.recordPortalLink(intent);
        return { body: { url: link } };
      }),

    /** The status to answer the identity service with. */
    async webhook(raw: Uint8Array, signature: string | null): Promise<204 | 401> {
      const event = identity?.webhook(raw, signature) ?? null;
      if (event === null) return 401;
      if (event === "ignored") return 204;
      if (event.kind === "connection") {
        log("sso_connection", { code: await storage.sso.connectionChanged(event) });
        return 204;
      }
      const { outcome, company_id, user_id } = await storage.sso.directoryUserChanged(event);
      log("scim_user", {
        code: outcome,
        ...(company_id ? { company_id } : {}),
        ...(user_id ? { user_id } : {}),
      });
      // At once, here; other tasks find out at their next check. Ending again, for an event
      // about somebody already deactivated, is harmless.
      if (company_id && user_id && !event.active) await options.ended(company_id, user_id);
      return 204;
    },
  };
}
