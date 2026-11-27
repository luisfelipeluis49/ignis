// Builds the IdentityPort from the environment (AGENTS.md 14, D-029).
import { FakeIdentity, type IdentityPort } from "./identity.ts";
import { WorkOs } from "./workos.ts";

/**
 * WorkOS when WORKOS_API_KEY and WORKOS_CLIENT_ID are set; otherwise the fake in dev, and nothing
 * outside it. Without WORKOS_WEBHOOK_SECRET every webhook is refused.
 */
export function createIdentity(env: Record<string, string | undefined>): IdentityPort | null {
  const webhookKey = env.WORKOS_WEBHOOK_SECRET || null;
  const apiKey = env.WORKOS_API_KEY;
  const clientId = env.WORKOS_CLIENT_ID;
  if (!apiKey || !clientId) return env.IGNIS_ENV === "dev" ? new FakeIdentity(webhookKey) : null;
  return new WorkOs({ apiKey, clientId, webhookKey });
}
