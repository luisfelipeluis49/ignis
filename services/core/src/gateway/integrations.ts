// Connections to calendars and Slack (D-024, D-039, D-043). The integration service holds the
// tokens; we hold its connection id, which no reply shows. Nothing here logs a link or a body.
import {
  INTEGRATION_PROVIDERS,
  type Integration,
  type IntegrationProvider,
  PERSONAL_INTEGRATION_PROVIDERS,
  type PersonalIntegrationProvider,
} from "@ignis/contracts";
import { IntegrationError, type IntegrationPort } from "../integrations/port.ts";
import { proposeSlackTerms } from "../integrations/slack-terms.ts";
import { errorCode, type Log } from "../log.ts";
import type { ModelPort } from "../models/types.ts";
import type { Scope, Storage } from "../storage/index.ts";
import type { Caller } from "./auth.ts";
import { adminOnly, type Reply } from "./company.ts";

export interface IntegrationOptions {
  /** Null: there is no integration service, so nothing connects and no webhook is accepted. */
  port: IntegrationPort | null;
  /** Reads Slack messages for glossary terms. Without it nothing is extracted. */
  model?: Pick<ModelPort, "extractTerms">;
}

type Owner = "company" | "me";

const NOT_AVAILABLE: Reply = {
  status: 503,
  code: "integrations_unavailable",
  message: "integrations are not set up",
};

export function integrationRoutes(storage: Storage, { port, model }: IntegrationOptions, log: Log) {
  const of = ({ identity }: Caller) => storage.forCompany(identity);
  const working = new Set<Promise<void>>();

  /** The company's routes are the admins'. */
  const as = (owner: Owner, caller: Caller, work: () => Promise<Reply>): Promise<Reply> =>
    owner === "company" ? adminOnly(caller, work) : work();
  const known = (owner: Owner, provider: string): boolean => {
    const all: readonly string[] =
      owner === "company" ? INTEGRATION_PROVIDERS : PERSONAL_INTEGRATION_PROVIDERS;
    return all.includes(provider);
  };
  const mine = (owner: Owner, caller: Caller) =>
    owner === "company" ? of(caller).companyIntegrations() : of(caller).myIntegrations();

  async function atService(work: () => Promise<Reply>): Promise<Reply> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof IntegrationError)) throw error;
      log("integration_failed", { code: error.code });
      const message = "the integration service did not answer as expected";
      return { status: 502, code: "integration_failed", message };
    }
  }

  /** After a Slack connection is made, in the scope of the admin who made it (RLS checks). */
  async function afterConnect(scope: Scope, integration_id: string): Promise<void> {
    if (!port) return;
    const repo = storage.forCompany(scope);
    const account = await repo.account();
    if (account?.status !== "active" || account.role !== "admin") return;
    const connection = (await repo.companyIntegrations()).find(
      (entry) => entry.integration_id === integration_id,
    );
    if (connection?.provider !== "slack") return;
    if (!model) log("slack_terms_skipped", { code: "no_model", company_id: scope.company_id });
    else await proposeSlackTerms({ repo, port, model, log });
  }

  return {
    list: (owner: Owner, caller: Caller) =>
      as(owner, caller, async () => {
        const found = await mine(owner, caller);
        const items: Integration[] = found.map(({ provider, status }) => ({ provider, status }));
        return { body: { items } };
      }),

    connect: (owner: Owner, caller: Caller, provider: string) =>
      as(owner, caller, async () => {
        if (!known(owner, provider)) return { status: 404 };
        if (!port) return NOT_AVAILABLE;
        const wanted = provider as IntegrationProvider;
        if (owner === "company" && wanted !== "slack") {
          if ((await of(caller).company()).plan !== "enterprise") {
            const message = "a shared team calendar needs the Enterprise plan";
            return { status: 403, code: "enterprise_only", message };
          }
        }
        return atService(async () => {
          // Connecting again replaces: the old grant is revoked rather than left behind.
          const before = (await mine(owner, caller)).find((entry) => entry.provider === wanted);
          if (before?.external_id) await port.remove(before.external_id, wanted);
          const integration_id =
            owner === "company"
              ? await of(caller).startIntegration("company", wanted)
              : await of(caller).startIntegration("me", wanted as PersonalIntegrationProvider);
          const { company_id, user_id } = caller.identity;
          const request = { integration_id, company_id, user_id, provider: wanted };
          return { body: { redirect_url: await port.connect(request) } };
        });
      }),

    disconnect: (owner: Owner, caller: Caller, provider: string) =>
      as(owner, caller, async () => {
        if (!known(owner, provider)) return { status: 404 };
        const wanted = provider as IntegrationProvider;
        const found = (await mine(owner, caller)).find((entry) => entry.provider === wanted);
        if (!found) return { status: 404 };
        return atService(async () => {
          // Revoked first: if that fails the row stays, so that it can be tried again.
          if (found.external_id) {
            if (!port) return NOT_AVAILABLE;
            await port.remove(found.external_id, wanted);
          }
          await of(caller).removeIntegration(owner, wanted);
          return { status: 204 };
        });
      }),

    /**
     * Revokes and removes every connection of the caller's own, for a deletion of their data
     * (D-073). One the service does not revoke keeps its row; its code is logged.
     */
    async forget(caller: Caller): Promise<void> {
      for (const found of await mine("me", caller)) {
        try {
          if (found.external_id) {
            if (!port) throw Object.assign(new Error("no service"), { code: "no_service" });
            await port.remove(found.external_id, found.provider);
          }
          await of(caller).removeIntegration("me", found.provider);
        } catch (error) {
          const { company_id } = caller.identity;
          log("integration_unrevoked", { company_id, code: errorCode(error) });
        }
      }
    },

    /** The status to answer the integration service with. */
    async webhook(raw: Uint8Array, signature: string | null): Promise<204 | 401> {
      const event = port?.webhook(raw, signature) ?? null;
      if (event === null) return 401;
      if (event === "ignored") return 204;
      const { integration_id, external_id, status, company_id, user_id } = event;
      // False: disconnected meanwhile. The answer is the same.
      const found = await storage.signIn.integrationEvent(
        integration_id,
        company_id,
        user_id,
        external_id,
        status,
      );
      if (found && status === "connected") {
        const work: Promise<void> = afterConnect({ company_id, user_id }, integration_id)
          // The code only: a message may quote what was read.
          .catch((error) => log("slack_terms_failed", { code: errorCode(error), company_id }))
          .finally(() => working.delete(work));
        working.add(work);
      }
      return 204;
    },

    /** Resolves once the extractions started so far are done. */
    async settled(): Promise<void> {
      await Promise.all(working);
    },
  };
}
