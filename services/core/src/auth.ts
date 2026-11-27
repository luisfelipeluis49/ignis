// HMAC-signed session tokens (13.5: the bearer token scopes the company). No sign-in flow in M0.
import { createHmac, timingSafeEqual } from "node:crypto";
import { ROLES, type Role } from "@ignis/contracts";
import { isUuid } from "./ids.ts";

export interface Identity {
  company_id: string;
  user_id: string;
  role: Role;
}

const mac = (key: string, body: string) => createHmac("sha256", key).update(body).digest();

/** A token with `only: "data"` is a deactivated person's: delete, nothing else (D-092). */
export type Limit = "data";

/** The token names the deployment's region, and counts in that region only (D-099). */
export function signToken(
  identity: Identity,
  key: string,
  region: string,
  ttlSeconds = 12 * 3600,
  only?: Limit,
): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const claims = { ...identity, region, exp, ...(only ? { only } : {}) };
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${mac(key, body).toString("base64url")}`;
}

/** Only a token of exactly that limit: without one asked for, a limited token is no token. */
export function verifyToken(
  token: string,
  key: string,
  region: string,
  only?: Limit,
): Identity | null {
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const expected = mac(key, body);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    const { company_id, user_id, role, exp } = claims;
    if (claims.only !== only || claims.region !== region) return null;
    // Ids are UUIDs (D-011).
    if (!isUuid(company_id) || !isUuid(user_id)) return null;
    if (!ROLES.includes(role)) return null;
    if (typeof exp !== "number" || exp * 1000 <= Date.now()) return null;
    return { company_id: company_id.toLowerCase(), user_id: user_id.toLowerCase(), role };
  } catch {
    return null;
  }
}

export function bearer(
  header: string | undefined,
  key: string,
  region: string,
  only?: Limit,
): Identity | null {
  const match = /^Bearer ([A-Za-z0-9_\-.]+)$/.exec(header ?? "");
  return match?.[1] ? verifyToken(match[1], key, region, only) : null;
}
