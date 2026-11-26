// The development and test fake of IntegrationPort: no network. Webhooks are checked exactly as
// Nango's are, with whatever key it is given.
import type { IntegrationProvider } from "@ignis/contracts";
import type { CalendarEvent, CalendarPort, CalendarProvider } from "./calendar.ts";
import {
  type ConnectRequest,
  channelIds,
  connectionEvent,
  IntegrationError,
  type IntegrationPort,
  signedBy,
} from "./port.ts";

export class FakeIntegrations implements IntegrationPort, CalendarPort {
  readonly connects: ConnectRequest[] = [];
  readonly removed: { external_id: string; provider: IntegrationProvider }[] = [];
  /** `metadata` of a connection, by its external id. */
  readonly metadata = new Map<string, unknown>();
  /** Messages by channel id. */
  readonly messages = new Map<string, string[]>();
  /** Calendar events by connection's external id. */
  readonly events = new Map<string, CalendarEvent[]>();
  /** Every call that reaches the service fails. */
  down = false;
  readonly #webhookKey: string | null;

  constructor(webhookKey: string | null = null) {
    this.#webhookKey = webhookKey;
  }

  #check(): void {
    if (this.down) throw new IntegrationError("network_error");
  }

  async connect(request: ConnectRequest): Promise<string> {
    this.#check();
    this.connects.push(request);
    return `https://integrations.invalid/connect/${request.integration_id}`;
  }

  async remove(external_id: string, provider: IntegrationProvider): Promise<void> {
    this.#check();
    this.removed.push({ external_id, provider });
  }

  async slackChannels(external_id: string): Promise<string[]> {
    this.#check();
    return channelIds(this.metadata.get(external_id));
  }

  async slackMessages(_external_id: string, channel: string): Promise<string[]> {
    this.#check();
    const found = this.messages.get(channel);
    if (!found) throw new IntegrationError("slack_refused");
    return found;
  }

  async calendarEvents(
    external_id: string,
    _provider: CalendarProvider,
    from: Date,
    to: Date,
  ): Promise<CalendarEvent[]> {
    this.#check();
    return (this.events.get(external_id) ?? []).filter(
      (event) => event.end > from.getTime() && event.start < to.getTime(),
    );
  }

  webhook(raw: Uint8Array, signature: string | null) {
    return signedBy(raw, signature, this.#webhookKey) ? connectionEvent(raw) : null;
  }
}
