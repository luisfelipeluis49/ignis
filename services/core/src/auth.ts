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

export function signToken(identity: Identity, key: string, ttlSeconds = 12 * 3600): string {
  const claims = { ...identity, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${mac(key, body).toString("base64url")}`;
}

export function verifyToken(token: string, key: string): Identity | null {
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const expected = mac(key, body);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    const { company_id, user_id, role, exp } = claims;
    // Ids are UUIDs (D-011).
    if (!isUuid(company_id) || !isUuid(user_id)) return null;
    if (!ROLES.includes(role)) return null;
    if (typeof exp !== "number" || exp * 1000 <= Date.now()) return null;
    return { company_id: company_id.toLowerCase(), user_id: user_id.toLowerCase(), role };
  } catch {
    return null;
  }
}

export function bearer(header: string | undefined, key: string): Identity | null {
  const match = /^Bearer ([A-Za-z0-9_\-.]+)$/.exec(header ?? "");
  return match?.[1] ? verifyToken(match[1], key) : null;
}
