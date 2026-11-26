// Who is asking (D-036). A session token says which person; whether they may still act, their role
// and their languages come from their row in `users`, read on every request and socket.
import type { AuthToken } from "@ignis/contracts";
import { bearer, type Identity, signToken } from "../auth.ts";
import type { Account, DeviceIdentity, Storage } from "../storage/index.ts";

/** The life of a session token. */
export const SESSION_TOKEN_SECONDS = 12 * 3600;

/** The person's account now; null when the company has no such person. */
export type People = (identity: Identity) => Promise<Account | null>;

export const storagePeople =
  (storage: Pick<Storage, "forCompany">): People =>
  (identity) =>
    storage.forCompany(identity).account();

export interface Caller {
  /** The role is the account's, not the token's. */
  identity: Identity;
  account: Account;
}

/** Null: no valid token, or no active person behind it. Throws when `people` cannot answer. */
export async function authenticate(
  authorization: string | null,
  signingKey: string,
  people: People,
): Promise<Caller | null> {
  const claimed = bearer(authorization ?? undefined, signingKey);
  if (!claimed) return null;
  const account = await people(claimed);
  // A guest (D-054) has no member rights: refused until a route admits one by name.
  if (account?.status !== "active" || account.role === "guest") return null;
  const { company_id, user_id } = claimed;
  return { identity: { company_id, user_id, role: account.role }, account };
}

export function sessionToken(identity: Identity, signingKey: string): AuthToken {
  // signToken floors to whole seconds: the same here, never later than the token's own end.
  const expires = Math.floor(Date.now() / 1000) + SESSION_TOKEN_SECONDS;
  return {
    token: signToken(identity, signingKey, SESSION_TOKEN_SECONDS),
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
