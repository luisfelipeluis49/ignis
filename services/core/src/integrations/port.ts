// The integration service (D-024), which holds every OAuth token: we keep only its connection id.
// Nothing here may log a body: a service's answers can carry tokens and what people wrote.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { IntegrationProvider, IntegrationStatus } from "@ignis/contracts";
import { isUuid } from "../ids.ts";

export interface ConnectRequest {
  /** Our id of the connection: the service sends it back in its webhook. */
  integration_id: string;
  company_id: string;
  /** Who started it. */
  user_id: string;
  provider: IntegrationProvider;
}

/** What the webhook says happened to a connection of ours. */
export interface ConnectionEvent {
  integration_id: string;
  company_id: string;
  user_id: string;
  /** The service's id of the connection; null when it failed. */
  external_id: string | null;
  status: IntegrationStatus;
}

export interface IntegrationPort {
  /** The address where the person grants access. */
  connect(request: ConnectRequest): Promise<string>;
  /** Revokes it at the service. One that is already gone is fine. */
  remove(external_id: string, provider: IntegrationProvider): Promise<void>;
  /** The channels an admin chose for the glossary (D-031): ids, from the connection's metadata. */
  slackChannels(external_id: string): Promise<string[]>;
  /** The recent messages people wrote in a channel. Never store or log them. */
  slackMessages(external_id: string, channel: string): Promise<string[]>;
  /** Null: not signed by the service. "ignored": signed, and nothing to do. */
  webhook(raw: Uint8Array, signature: string | null): ConnectionEvent | "ignored" | null;
}

/** Carries a code only: never an answer's body. */
export class IntegrationError extends Error {
  override name = "IntegrationError";
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export const MAX_CHANNELS = 20;
const CHANNEL = /^[CG][A-Z0-9]{5,20}$/;

/** The channel ids of a connection's `metadata.channels`; anything else is left out. */
export function channelIds(metadata: unknown): string[] {
  const channels = (metadata as { channels?: unknown } | null | undefined)?.channels;
  if (!Array.isArray(channels)) return [];
  const ids = channels.filter((id): id is string => typeof id === "string" && CHANNEL.test(id));
  return [...new Set(ids)].slice(0, MAX_CHANNELS);
}

/**
 * Nango's webhook: `X-Nango-Hmac-Sha256` is the hex HMAC-SHA256 of the raw body with the
 * environment's webhook signing key, not its API key
 * (https://nango.dev/docs/guides/platform/webhooks-from-nango). Without a key, nothing passes.
 */
export function signedBy(raw: Uint8Array, signature: string | null, key: string | null): boolean {
  if (!key || !signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", key).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

/** The body of a webhook whose signature passed. Only `auth` webhooks matter here. */
export function connectionEvent(raw: Uint8Array): ConnectionEvent | "ignored" {
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(new TextDecoder().decode(raw)) ?? {};
  } catch {
    return "ignored";
  }
  const { type, operation, success, connectionId } = body;
  const tags = (body.tags ?? {}) as Record<string, unknown>;
  const { integration_id, company_id, user_id } = tags;
  if (type !== "auth" || !isUuid(integration_id) || !isUuid(company_id) || !isUuid(user_id))
    return "ignored";
  const made = operation === "creation" || operation === "override";
  // A refresh is reported when it fails. A deletion is one we asked for, possibly of a
  // connection that another has already replaced: it changes nothing.
  if (!made && !(operation === "refresh" && success === false)) return "ignored";
  const connected = made && success === true;
  if (connected && (typeof connectionId !== "string" || !connectionId)) return "ignored";
  return {
    integration_id,
    company_id,
    user_id,
    external_id: connected ? (connectionId as string) : null,
    status: connected ? "connected" : "error",
  };
}
