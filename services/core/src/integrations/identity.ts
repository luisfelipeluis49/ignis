// The identity service for SSO and SCIM (D-029, D-077), behind a port: WorkOS, and a fake for
// development and tests. Nothing here may log a link, a code, an address or a body.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** How old (or early) a webhook's signature may be. The SDK's default; see workos.ts. */
export const SIGNATURE_TOLERANCE_MS = 180_000;
export const IDENTITY_SIGNATURE_HEADER = "workos-signature";

/** What a finished SSO sign-in says. The address is NOT verified by the service. */
export interface SsoProfile {
  organization_id: string;
  email: string;
}

export interface ConnectionChange {
  kind: "connection";
  event_id: string;
  organization_id: string;
  connection_id: string;
  active: boolean;
  deleted: boolean;
  at: Date;
}

export interface DirectoryUserChange {
  kind: "directory_user";
  event_id: string;
  organization_id: string;
  directory_user_id: string;
  active: boolean;
  deleted: boolean;
  /** Lower case; null when the directory sent none that can be one. */
  email: string | null;
  /** Never empty. */
  display_name: string;
  at: Date;
}

export type IdentityEvent = ConnectionChange | DirectoryUserChange;

export type PortalIntent = "sso" | "dsync";

export interface IdentityPort {
  /** Where the browser goes to sign in. No call is made. */
  authorizationUrl(request: { organization_id: string; redirect: string; state: string }): string;
  /** Null: the code is not good. Throws IdentityError when the service cannot be asked. */
  exchange(code: string): Promise<SsoProfile | null>;
  /** The company's organization at the service, made once. Ids and domains go; no names. */
  ensureOrganization(company_id: string, domains: string[]): Promise<string>;
  /** A short-lived address of the service's own set-up pages for the company's IT. */
  portalLink(organization_id: string, intent: PortalIntent): Promise<string>;
  /** Null: not signed by the service, or too old. "ignored": signed, and nothing to do. */
  webhook(raw: Uint8Array, signature: string | null): IdentityEvent | "ignored" | null;
}

/** Carries a code only: never an answer's body. */
export class IdentityError extends Error {
  override name = "IdentityError";
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

const mac = (key: string, timestamp: string, raw: Uint8Array): Buffer =>
  createHmac("sha256", key).update(`${timestamp}.`).update(raw).digest();

/** The header the service would send: for the fake and tests. */
export function signWebhook(raw: Uint8Array | string, key: string, at = Date.now()): string {
  const body = typeof raw === "string" ? new TextEncoder().encode(raw) : raw;
  return `t=${at}, v1=${mac(key, String(at), body).toString("hex")}`;
}

/**
 * `WorkOS-Signature: t=<ms since 1970>, v1=<hex HMAC-SHA256 of "t.body">`
 * (https://workos.com/docs/events/data-syncing/webhooks). Without a key, nothing passes.
 */
export function webhookSigned(
  raw: Uint8Array,
  header: string | null,
  key: string | null,
  now = Date.now(),
): boolean {
  const found = /^t=(\d{1,16}),\s*v1=([0-9a-fA-F]{64})$/.exec(header ?? "");
  if (!key || !found) return false;
  const [, timestamp = "", signature = ""] = found;
  if (Math.abs(now - Number(timestamp)) > SIGNATURE_TOLERANCE_MS) return false;
  return timingSafeEqual(Buffer.from(signature, "hex"), mac(key, timestamp, raw));
}

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const id = (value: unknown): string | null =>
  typeof value === "string" && ID.test(value) ? value : null;

const MAX_EMAIL = 254;
const MAX_NAME = 100;
/** One "@", no spaces or control characters. */
export function address(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused
  if (email.length > MAX_EMAIL || !/^[^\s@\u0000-\u001f]+@[^\s@\u0000-\u001f]+$/.test(email))
    return null;
  return email;
}

function displayName(data: Record<string, unknown>, email: string | null): string {
  const parts = [data.first_name, data.last_name].filter((part) => typeof part === "string");
  const full = typeof data.name === "string" && data.name.trim() ? data.name : parts.join(" ");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is removed
  const clean = full.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return (clean || email?.split("@")[0] || "Member").slice(0, MAX_NAME);
}

/**
 * The events that matter: connection.activated|deactivated|deleted and
 * dsync.user.created|updated|deleted (https://workos.com/docs/events). Groups and roles are not
 * read: roles stay in Ignis (D-077).
 */
export function identityEvent(raw: Uint8Array): IdentityEvent | "ignored" {
  let body: { event?: unknown; id?: unknown; created_at?: unknown; data?: unknown };
  try {
    body = JSON.parse(new TextDecoder().decode(raw)) ?? {};
  } catch {
    return "ignored";
  }
  const { event } = body;
  const data = (body.data ?? {}) as Record<string, unknown>;
  const event_id = id(body.id);
  const organization_id = id(data.organization_id);
  const object = id(data.id);
  const stamp = typeof data.updated_at === "string" ? data.updated_at : body.created_at;
  const at = new Date(typeof stamp === "string" ? stamp : Number.NaN);
  if (typeof event !== "string" || !event_id || !organization_id || !object) return "ignored";
  if (Number.isNaN(at.getTime())) return "ignored";
  const common = { event_id, organization_id, at };

  const connection = /^connection\.(activated|deactivated|deleted)$/.exec(event)?.[1];
  if (connection) {
    const active = connection === "activated";
    const deleted = connection === "deleted";
    return { kind: "connection", ...common, connection_id: object, active, deleted };
  }

  const change = /^dsync\.user\.(created|updated|deleted)$/.exec(event)?.[1];
  if (!change) return "ignored";
  const deleted = change === "deleted";
  const { state } = data;
  // A state we do not know creates nobody and deactivates nobody.
  if (!deleted && state !== "active" && state !== "inactive" && state !== "suspended")
    return "ignored";
  const email = address(data.email);
  return {
    kind: "directory_user",
    ...common,
    directory_user_id: object,
    active: !deleted && state === "active",
    deleted,
    email,
    display_name: displayName(data, email),
  };
}

/**
 * For development and tests: no call leaves the process. A code is good only after `grant` made
 * it, so a running development server accepts none.
 */
export class FakeIdentity implements IdentityPort {
  readonly #codes = new Map<string, SsoProfile>();
  readonly #webhookKey: string | null;
  readonly organizations = new Map<string, { company_id: string; domains: string[] }>();
  readonly links: { organization_id: string; intent: PortalIntent }[] = [];

  constructor(webhookKey: string | null = null) {
    this.#webhookKey = webhookKey;
  }

  /** A one-time code, as the service would give after the identity provider's page. */
  grant(profile: SsoProfile): string {
    const code = randomBytes(24).toString("base64url");
    this.#codes.set(code, profile);
    return code;
  }

  authorizationUrl(request: { organization_id: string; redirect: string; state: string }): string {
    const query = new URLSearchParams({
      organization: request.organization_id,
      redirect_uri: request.redirect,
      state: request.state,
    });
    return `https://sso.invalid/authorize?${query}`;
  }

  async exchange(code: string): Promise<SsoProfile | null> {
    const profile = this.#codes.get(code) ?? null;
    this.#codes.delete(code);
    return profile;
  }

  async ensureOrganization(company_id: string, domains: string[]): Promise<string> {
    const organization = `org_fake_${company_id}`;
    this.organizations.set(organization, { company_id, domains });
    return organization;
  }

  async portalLink(organization_id: string, intent: PortalIntent): Promise<string> {
    this.links.push({ organization_id, intent });
    return `https://sso.invalid/portal/${randomBytes(16).toString("base64url")}`;
  }

  webhook(raw: Uint8Array, signature: string | null) {
    return webhookSigned(raw, signature, this.#webhookKey) ? identityEvent(raw) : null;
  }
}
