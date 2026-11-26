// Nango (D-024) behind IntegrationPort. Checked against its API reference on 2026-11-26
// (https://nango.dev/docs/reference/backend/http-api/...): connect/sessions/create,
// connections/get, connections/delete and proxy/get; and Slack's
// https://docs.slack.dev/reference/methods/conversations.history. Never called live.
import type { IntegrationProvider } from "@ignis/contracts";
import {
  type CalendarEvent,
  type CalendarPort,
  type CalendarProvider,
  eventsRequest,
  OWNER_REQUEST,
  parseEvents,
  parseOwner,
} from "./calendar.ts";
import {
  type ConnectRequest,
  channelIds,
  connectionEvent,
  IntegrationError,
  type IntegrationPort,
  signedBy,
} from "./port.ts";

const NANGO_URL = "https://api.nango.dev";
const TIMEOUT_MS = 15_000;
/** One page per channel: Slack advises at most 200. */
const MESSAGES_PER_CHANNEL = 200;

export interface NangoOptions {
  secretKey: string;
  /** Null: every webhook is refused. */
  webhookKey: string | null;
  /** The integrations' unique keys, as set up in Nango. */
  integrations: Record<IntegrationProvider, string>;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

export class Nango implements IntegrationPort, CalendarPort {
  readonly #options: NangoOptions;

  constructor(options: NangoOptions) {
    this.#options = options;
  }

  async #call(path: string, init: RequestInit = {}, accept: number[] = []): Promise<unknown> {
    const send = this.#options.fetch ?? fetch;
    let response: Response;
    try {
      response = await send(`${NANGO_URL}${path}`, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { authorization: `Bearer ${this.#options.secretKey}`, ...init.headers },
      });
    } catch {
      throw new IntegrationError("network_error");
    }
    if (accept.includes(response.status)) return null;
    if (!response.ok) throw new IntegrationError(`http_${response.status}`);
    return response.json().catch(() => {
      throw new IntegrationError("invalid_answer");
    });
  }

  async connect({ integration_id, company_id, user_id, provider }: ConnectRequest) {
    const answer = (await this.#call("/connect/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      // Ids of ours only: no name or address goes to the service.
      body: JSON.stringify({
        tags: { integration_id, company_id, user_id },
        allowed_integrations: [this.#options.integrations[provider]],
      }),
    })) as { data?: { connect_link?: unknown } } | null;
    const link = answer?.data?.connect_link;
    if (typeof link !== "string" || !link.startsWith("https://"))
      throw new IntegrationError("no_connect_link");
    return link;
  }

  #connection(external_id: string, provider: IntegrationProvider): string {
    const key = encodeURIComponent(this.#options.integrations[provider]);
    return `/connections/${encodeURIComponent(external_id)}?provider_config_key=${key}`;
  }

  async remove(external_id: string, provider: IntegrationProvider): Promise<void> {
    await this.#call(this.#connection(external_id, provider), { method: "DELETE" }, [404]);
  }

  async slackChannels(external_id: string): Promise<string[]> {
    // The answer also carries the credentials: only the metadata is looked at.
    const answer = (await this.#call(this.#connection(external_id, "slack"))) as {
      metadata?: unknown;
    } | null;
    return channelIds(answer?.metadata);
  }

  async slackMessages(external_id: string, channel: string): Promise<string[]> {
    const query = new URLSearchParams({ channel, limit: String(MESSAGES_PER_CHANNEL) });
    const answer = (await this.#call(`/proxy/conversations.history?${query}`, {
      headers: {
        "connection-id": external_id,
        "provider-config-key": this.#options.integrations.slack,
      },
    })) as { ok?: unknown; messages?: unknown } | null;
    // Slack answers 200 with ok: false (the app not invited to the channel, for one).
    if (answer?.ok !== true || !Array.isArray(answer.messages))
      throw new IntegrationError("slack_refused");
    return answer.messages.flatMap((message) => {
      const { type, subtype, bot_id, text } = (message ?? {}) as Record<string, unknown>;
      // Joins, topic changes and bots are not people writing.
      return type === "message" && !subtype && !bot_id && typeof text === "string" ? [text] : [];
    });
  }

  async calendarEvents(
    external_id: string,
    provider: CalendarProvider,
    from: Date,
    to: Date,
  ): Promise<CalendarEvent[]> {
    const proxy = (path: string) =>
      this.#call(`/proxy${path}`, {
        headers: {
          "connection-id": external_id,
          "provider-config-key": this.#options.integrations[provider],
        },
      });
    const [answer, calendar] = await Promise.all([
      proxy(eventsRequest(provider, from, to)),
      provider === "microsoft" ? proxy(OWNER_REQUEST) : null,
    ]);
    return parseEvents(provider, answer, parseOwner(calendar));
  }

  webhook(raw: Uint8Array, signature: string | null) {
    return signedBy(raw, signature, this.#options.webhookKey) ? connectionEvent(raw) : null;
  }
}
