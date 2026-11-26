// Builds the IntegrationPort from the environment (AGENTS.md 14, D-024).
import type { CalendarPort } from "./calendar.ts";
import { FakeIntegrations } from "./fake.ts";
import { Nango } from "./nango.ts";
import type { IntegrationPort } from "./port.ts";

export type { CalendarEvent, CalendarPort, CalendarProvider } from "./calendar.ts";
export { IntegrationError, type IntegrationPort } from "./port.ts";

/**
 * Nango when NANGO_SECRET_KEY is set; otherwise the fake in dev, and nothing outside it (the
 * integration routes then answer 503). Without NANGO_WEBHOOK_SIGNING_KEY every webhook is refused.
 */
export function createIntegrations(
  env: Record<string, string | undefined>,
): (IntegrationPort & CalendarPort) | null {
  const webhookKey = env.NANGO_WEBHOOK_SIGNING_KEY || null;
  if (!env.NANGO_SECRET_KEY)
    return env.IGNIS_ENV === "dev" ? new FakeIntegrations(webhookKey) : null;
  return new Nango({
    secretKey: env.NANGO_SECRET_KEY,
    webhookKey,
    integrations: {
      google: env.IGNIS_NANGO_GOOGLE_ID || "google-calendar",
      microsoft: env.IGNIS_NANGO_MICROSOFT_ID || "outlook",
      slack: env.IGNIS_NANGO_SLACK_ID || "slack",
    },
  });
}
