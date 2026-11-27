// Magic-link sign-in (D-036): the two requests without a bearer token. The emailed link opens the
// web app, which asks for a click before it exchanges the token. Nothing here logs an address, a link or a token. The reply to a request for a link
// is given before the address is looked up, so that neither it nor its timing says whether anybody
// has that address.
import {
  type MagicLinkExchangeRequest,
  type MagicLinkRequest,
  validateMagicLinkExchangeRequest,
  validateMagicLinkRequest,
} from "@ignis/contracts";
import { type EmailPort, signInEmail } from "../integrations/email.ts";
import { errorCode, type Log } from "../log.ts";
import { WrongRegion } from "../region.ts";
import type { SignInRepository } from "../storage/index.ts";
import { sessionToken } from "./auth.ts";
import { type RateLimiter, rateKey } from "./ratelimit.ts";

/** Per window of RATE_WINDOW_SECONDS. */
export const LINKS_PER_EMAIL = 5;
export const LINKS_PER_IP = 20;
export const EXCHANGES_PER_TOKEN = 5;
export const EXCHANGES_PER_IP = 30;

const MAX_EMAIL = 254;

export interface SignInOptions {
  /** Null: there is no sender, and no link is made. */
  email: EmailPort | null;
  /**
   * The web app's sign-in address, never taken from a request. Its origin alone may call the
   * web app's routes from a browser. Empty when not configured, which is only without a sender.
   */
  url: string;
  limiter: RateLimiter;
}

export function signInRoutes(
  signIn: SignInRepository,
  /** Whether the address's domain may only sign in through SSO (D-077). */
  ssoRequired: (email: string) => Promise<boolean>,
  signingKey: string,
  region: string,
  /** The region of a person's company. */
  regionOf: (person: { company_id: string; user_id: string }) => Promise<string>,
  { email, url, limiter }: SignInOptions,
  log: Log,
) {
  const sending = new Set<Promise<void>>();

  async function send(address: string, sender: EmailPort): Promise<void> {
    const link = await signIn.issueSignIn(address, region);
    if (!link) return;
    const { native_language, token, data_only } = link;
    await sender.send(signInEmail(address, native_language, url, token, data_only));
  }

  return {
    /** The status to answer with. */
    async request(body: unknown, ip: string): Promise<202 | 403 | 422 | 429 | 503> {
      if (!validateMagicLinkRequest(body)) return 422;
      const address = (body as MagicLinkRequest).email.trim().toLowerCase();
      if (!address.includes("@") || address.length > MAX_EMAIL) return 422;
      if (!(await limiter.take(rateKey(signingKey, "link-ip", ip), LINKS_PER_IP))) return 429;
      if (!(await limiter.take(rateKey(signingKey, "link-email", address), LINKS_PER_EMAIL)))
        return 429;
      const required = await ssoRequired(address);
      if (!email) return required ? 403 : 503;
      // Also where SSO is required: a deactivated person still gets their data link (D-089), and
      // the database gives an active one nothing there. After the answer is settled.
      const work: Promise<void> = send(address, email)
        // The code only: a message may quote the address.
        .catch((error) => log("sign_in_failed", { code: errorCode(error) }))
        .finally(() => sending.delete(work));
      sending.add(work);
      // 403 sso_required. By the domain alone: it says nothing about the address itself.
      return required ? 403 : 202;
    },

    /** The session token, or the status that refuses. */
    async exchange(body: unknown, ip: string) {
      if (!validateMagicLinkExchangeRequest(body)) return 422;
      const token = (body as MagicLinkExchangeRequest).token.trim();
      if (!(await limiter.take(rateKey(signingKey, "exchange-ip", ip), EXCHANGES_PER_IP)))
        return 429;
      if (!(await limiter.take(rateKey(signingKey, "exchange-token", token), EXCHANGES_PER_TOKEN)))
        return 429;
      const person = await signIn.exchangeSignIn(token);
      if (!person) return 401;
      const { data_only, ...identity } = person;
      if ((await regionOf(identity)) !== region) throw new WrongRegion();
      return sessionToken(identity, signingKey, region, data_only);
    },

    /** Resolves once the links asked for so far are sent. */
    async settled(): Promise<void> {
      await Promise.all(sending);
    },
  };
}

/** The CORS headers for a request of `origin`: none unless it is the web app's own. */
export function webAppCors(url: string, origin: string | null): Record<string, string> {
  if (!url || origin !== new URL(url).origin) return {};
  return { "access-control-allow-origin": origin, vary: "origin" };
}

// Not the integration or identity service's webhook, the stream, session creation (the web app captures no
// audio), health or the dev routes.
const WEB_APP_PATH =
  /^\/v1\/(auth\/magic-link(\/exchange)?|auth\/sso\/(start|exchange)|me(\/.*)?|company\/.+|integrations(\/(?!(workos\/)?webhook$).*)?|rooms(\/[^/]+(\/join)?)?|devices\/(room\/pair|(?!room$)[^/]+)|sessions\/[^/]+\/stop|meetings\/[^/]+\/transcript)$/;

/** The routes the web app calls from a browser. */
export const webAppPath = (path: string): boolean => WEB_APP_PATH.test(path);

export const PREFLIGHT = {
  "access-control-allow-methods": "GET, POST, PATCH, PUT, DELETE",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-max-age": "600",
};
