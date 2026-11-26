// Magic-link sign-in (D-036): the two requests without a bearer token, and the page the emailed
// link opens. Nothing here logs an address, a link or a token. The reply to a request for a link
// is given before the address is looked up, so that neither it nor its timing says whether anybody
// has that address.
import { createHash } from "node:crypto";
import {
  type MagicLinkExchangeRequest,
  type MagicLinkRequest,
  validateMagicLinkExchangeRequest,
  validateMagicLinkRequest,
} from "@ignis/contracts";
import { type EmailPort, signInEmail } from "../integrations/email.ts";
import { errorCode, type Log } from "../log.ts";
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
  /** The address of the page below, as people reach it. Never taken from a request. */
  url: string;
  limiter: RateLimiter;
}

export function signInRoutes(
  signIn: SignInRepository,
  signingKey: string,
  { email, url, limiter }: SignInOptions,
  log: Log,
) {
  const sending = new Set<Promise<void>>();

  async function send(address: string, sender: EmailPort): Promise<void> {
    const link = await signIn.issueSignIn(address);
    if (!link) return;
    await sender.send(signInEmail(address, link.native_language, url, link.token));
  }

  return {
    /** The status to answer with. */
    async request(body: unknown, ip: string): Promise<202 | 422 | 429 | 503> {
      if (!validateMagicLinkRequest(body)) return 422;
      const address = (body as MagicLinkRequest).email.trim().toLowerCase();
      if (!address.includes("@") || address.length > MAX_EMAIL) return 422;
      if (!(await limiter.take(rateKey("link-ip", ip), LINKS_PER_IP))) return 429;
      if (!(await limiter.take(rateKey("link-email", address), LINKS_PER_EMAIL))) return 429;
      if (!email) return 503;
      const work: Promise<void> = send(address, email)
        // The code only: a message may quote the address.
        .catch((error) => log("sign_in_failed", { code: errorCode(error) }))
        .finally(() => sending.delete(work));
      sending.add(work);
      return 202;
    },

    /** The session token, or the status that refuses. */
    async exchange(body: unknown, ip: string) {
      if (!validateMagicLinkExchangeRequest(body)) return 422;
      const token = (body as MagicLinkExchangeRequest).token.trim();
      if (!(await limiter.take(rateKey("exchange-ip", ip), EXCHANGES_PER_IP))) return 429;
      if (!(await limiter.take(rateKey("exchange-token", token), EXCHANGES_PER_TOKEN))) return 429;
      const person = await signIn.exchangeSignIn(token);
      return person ? sessionToken(person, signingKey) : 401;
    },

    /** Resolves once the links asked for so far are sent. */
    async settled(): Promise<void> {
      await Promise.all(sending);
    },
  };
}

// The page of the emailed link. A mail scanner that opens it uses nothing up: the exchange needs
// the click. Not part of the HTTP API of 13.5.
const SCRIPT = `
const token = new URLSearchParams(location.hash.slice(1)).get("token");
history.replaceState(null, "", location.pathname);
const button = document.getElementById("go");
const status = document.getElementById("status");
const result = document.getElementById("result");
if (!token) { button.disabled = true; status.textContent = "This link is not complete."; }
button.addEventListener("click", async () => {
  button.disabled = true;
  const response = await fetch("/v1/auth/magic-link/exchange", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
  }).catch(() => null);
  if (!response || !response.ok) {
    status.textContent = "This link does not work. Ask for a new one.";
    return;
  }
  result.value = (await response.json()).token;
  result.hidden = false;
  status.textContent = "Signed in. Your session token, to paste into the app:";
});
`;

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in to Ignis</title>
</head>
<body>
<h1>Sign in to Ignis</h1>
<button id="go" type="button">Sign in</button>
<p id="status" role="status"></p>
<textarea id="result" rows="6" cols="40" readonly hidden aria-label="Session token"></textarea>
<script>${SCRIPT}</script>
</body>
</html>
`;

const POLICY = [
  "default-src 'none'",
  `script-src 'sha256-${createHash("sha256").update(SCRIPT).digest("base64")}'`,
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export const signInPage = (): Response =>
  new Response(PAGE, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-security-policy": POLICY,
    },
  });
