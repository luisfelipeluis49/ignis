// Who is asking (D-036). A session token says which person; whether they may still act, their role
// and their languages come from their row in `users`, read on every request and socket.
import type { AuthToken } from "@ignis/contracts";
import { bearerDetails, type Identity, signToken } from "../auth.ts";
import type { IgnisEnv } from "../config.ts";
import { WrongRegion } from "../region.ts";
import type { Account, DeviceIdentity, Storage } from "../storage/index.ts";
import type { TokenRevocation } from "./revocation.ts";

/** The life of a session token. */
export const SESSION_TOKEN_SECONDS = 12 * 3600;

/** The person's account now; null when the company has no such person. */
export type People = (identity: Identity) => Promise<Account | null>;

/** Throws WrongRegion for a person of another region's company (D-099). */
export const storagePeople =
  (storage: Pick<Storage, "forCompany">, region: string): People =>
  async (identity) => {
    const company = storage.forCompany(identity);
    const account = await company.account();
    if (account && (await company.company()).region !== region) throw new WrongRegion();
    return account;
  };

export interface Caller {
  /** The role is the account's, not the token's. */
  identity: Identity;
  account: Account;
  token?: { jti: string | null; exp: number };
}

const PROTOCOL = "ignis.v1";
const TOKEN_PROTOCOL = "ignis.token.";

/**
 * What a socket upgrade authenticates with (13.1): its Authorization header, or for a web page,
 * which cannot set one, the token offered as a subprotocol (D-063). `reply` goes on the upgrade;
 * it never repeats the token. Neither is ever logged.
 */
export function socketCredentials(headers: Headers) {
  const offered = (headers.get("sec-websocket-protocol") ?? "").split(",").map((p) => p.trim());
  const versioned = offered.includes(PROTOCOL);
  const [token, extra] = versioned ? offered.filter((p) => p.startsWith(TOKEN_PROTOCOL)) : [];
  const fromProtocol =
    token && extra === undefined ? `Bearer ${token.slice(TOKEN_PROTOCOL.length)}` : null;
  return {
    authorization: headers.get("authorization") ?? fromProtocol,
    reply: versioned ? { "sec-websocket-protocol": PROTOCOL } : undefined,
  };
}

/**
 * Null: no valid token, or no active person behind it. Throws when `people` cannot answer. A guest
 * (D-054) has no member rights: refused unless the route admits guests by name.
 */
export async function authenticate(
  authorization: string | null,
  signingKey: string,
  region: string,
  env: IgnisEnv,
  people: People,
  guests = false,
  revocation?: TokenRevocation,
): Promise<Caller | null> {
  const claimed = bearerDetails(authorization ?? undefined, signingKey, region, env);
  if (!claimed) return null;
  if (revocation && claimed.jti && (await revocation.isRevoked(claimed.jti))) return null;
  const account = await people(claimed.identity);
  if (account?.status !== "active" || (account.role === "guest" && !guests)) return null;
  const { company_id, user_id } = claimed.identity;
  return {
    identity: { company_id, user_id, role: account.role },
    account,
    token: { jti: claimed.jti, exp: claimed.exp },
  };
}

/**
 * A deactivated person, with the token of a data link (D-089), for the deletion of their own data
 * only (D-092). A token from before they were deactivated is not one, and neither is theirs once the
 * account is active again.
 */
export async function authenticateClosed(
  authorization: string | null,
  signingKey: string,
  region: string,
  env: IgnisEnv,
  people: People,
  revocation?: TokenRevocation,
): Promise<Caller | null> {
  const claimed = bearerDetails(authorization ?? undefined, signingKey, region, env, "data");
  if (!claimed) return null;
  if (revocation && claimed.jti && (await revocation.isRevoked(claimed.jti))) return null;
  const account = await people(claimed.identity);
  if (account?.status !== "deactivated") return null;
  const { company_id, user_id } = claimed.identity;
  return {
    identity: { company_id, user_id, role: account.role },
    account,
    token: { jti: claimed.jti, exp: claimed.exp },
  };
}

export function sessionToken(
  identity: Identity,
  signingKey: string,
  region: string,
  env: IgnisEnv,
  dataOnly = false,
): AuthToken {
  // signToken floors to whole seconds: the same here, never later than the token's own end.
  const expires = Math.floor(Date.now() / 1000) + SESSION_TOKEN_SECONDS;
  return {
    token: signToken(
      identity,
      signingKey,
      region,
      env,
      SESSION_TOKEN_SECONDS,
      dataOnly ? "data" : undefined,
    ),
    expires_at: new Date(expires * 1000).toISOString(),
  };
}

/**
 * A room device (D-061), by its opaque token. It is no person: `authenticate` refuses the same
 * token, so only a route that asks here admits a device, and only for its `room_id`.
 */
export async function authenticateDevice(
  authorization: string | null,
  devices: Storage["devices"],
): Promise<DeviceIdentity | null> {
  const token = deviceBearer(authorization);
  return token ? devices.identify(token) : null;
}

/** The opaque device token of the header, if it has that shape. */
export const deviceBearer = (authorization: string | null): string | null =>
  /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? "")?.[1] ?? null;
