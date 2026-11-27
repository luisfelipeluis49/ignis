// WorkOS (D-029) behind IdentityPort. Never called live. Checked on 2026-11-26 in its docs:
//   https://workos.com/docs/reference/sso/get-authorization-url
//   https://workos.com/docs/reference/sso/profile/get-profile-and-token (JSON body; code 10 min)
//   https://workos.com/docs/reference/organization
//   https://workos.com/docs/reference/admin-portal/portal-link/generate and /docs/admin-portal
//   https://workos.com/docs/events and /docs/events/data-syncing/webhooks
// NOT verified in the docs, to check before the first live use:
//   - that /sso/token's `client_secret` is the API key (so does their Node SDK, which sends the
//     body form-encoded where the docs' example sends JSON);
//   - the signature tolerance of 180 s (the SDK's default; the docs say "usually 3-5 minutes");
//   - that the organization calls take the same bearer API key as the portal link.
import {
  address,
  IdentityError,
  type IdentityPort,
  identityEvent,
  type PortalIntent,
  type SsoProfile,
  webhookSigned,
} from "./identity.ts";

const WORKOS_URL = "https://api.workos.com";
const TIMEOUT_MS = 15_000;
const ORGANIZATION = /^[A-Za-z0-9_-]{1,128}$/;

export interface WorkOsOptions {
  apiKey: string;
  clientId: string;
  /** Null: every webhook is refused. */
  webhookKey: string | null;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

export class WorkOs implements IdentityPort {
  readonly #options: WorkOsOptions;

  constructor(options: WorkOsOptions) {
    this.#options = options;
  }

  async #send(path: string, body?: unknown): Promise<Response> {
    const send = this.#options.fetch ?? fetch;
    try {
      return await send(`${WORKOS_URL}${path}`, {
        method: body === undefined ? "GET" : "POST",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          authorization: `Bearer ${this.#options.apiKey}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new IdentityError("network_error");
    }
  }

  async #json(response: Response): Promise<Record<string, unknown>> {
    if (!response.ok) throw new IdentityError(`http_${response.status}`);
    const body = await response.json().catch(() => null);
    if (!body || typeof body !== "object") throw new IdentityError("invalid_answer");
    return body as Record<string, unknown>;
  }

  authorizationUrl(request: { organization_id: string; redirect: string; state: string }): string {
    // No login_hint: no address goes to the service from here.
    const query = new URLSearchParams({
      response_type: "code",
      client_id: this.#options.clientId,
      organization: request.organization_id,
      redirect_uri: request.redirect,
      state: request.state,
    });
    return `${WORKOS_URL}/sso/authorize?${query}`;
  }

  async exchange(code: string): Promise<SsoProfile | null> {
    const response = await this.#send("/sso/token", {
      client_id: this.#options.clientId,
      client_secret: this.#options.apiKey,
      grant_type: "authorization_code",
      code,
    });
    // A used, old or made-up code. 401 and 403 are our own credentials: a failure, not a refusal.
    if (response.status === 400 || response.status === 404 || response.status === 422) return null;
    const { profile } = await this.#json(response);
    const found = (profile ?? {}) as { organization_id?: unknown; email?: unknown };
    const organization_id = found.organization_id;
    const email = address(found.email);
    if (typeof organization_id !== "string" || !ORGANIZATION.test(organization_id) || !email)
      return null;
    return { organization_id, email };
  }

  async ensureOrganization(company_id: string, domains: string[]): Promise<string> {
    let response = await this.#send(`/organizations/external_id/${encodeURIComponent(company_id)}`);
    if (response.status === 404)
      response = await this.#send("/organizations", {
        // Our id, not the company's name.
        name: company_id,
        external_id: company_id,
        // The operator verified them already (D-047).
        domain_data: domains.map((domain) => ({ domain, state: "verified" })),
      });
    const found = await this.#json(response);
    // Never bind a company to an organization that is not marked as its own.
    if (found.external_id !== company_id) throw new IdentityError("wrong_organization");
    if (typeof found.id !== "string" || !ORGANIZATION.test(found.id))
      throw new IdentityError("invalid_answer");
    return found.id;
  }

  async portalLink(organization_id: string, intent: PortalIntent): Promise<string> {
    const { link } = await this.#json(
      await this.#send("/portal/generate_link", { organization: organization_id, intent }),
    );
    if (typeof link !== "string" || !link.startsWith("https://"))
      throw new IdentityError("no_portal_link");
    return link;
  }

  webhook(raw: Uint8Array, signature: string | null) {
    return webhookSigned(raw, signature, this.#options.webhookKey) ? identityEvent(raw) : null;
  }
}
