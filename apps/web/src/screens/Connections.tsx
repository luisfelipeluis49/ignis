// Calendars and Slack (D-039, D-043): the person's own, or the team's for admins.
import type { IntegrationProvider } from "@ignis/contracts";
import { useCallback } from "react";
import { type Api, ApiError, type Owner, safeRedirect } from "../api.ts";
import { useAction, useLoad } from "../hooks.ts";
import { Failure } from "../parts.tsx";
import type { Text } from "../text.ts";

/** Shown as planned, with nothing to press (D-136). */
const PLANNED = ["Notion", "Confluence", "Jira"];

const PROVIDERS: Record<Owner, readonly IntegrationProvider[]> = {
  me: ["google", "microsoft"],
  company: ["slack", "google", "microsoft"],
};

export function Connections(props: {
  api: Api;
  t: Text;
  owner: Owner;
  /** Leaves for the integration service's page. */
  navigate: (url: string) => void;
}) {
  const { api, t, owner } = props;
  const { data, error, reload } = useLoad(useCallback(() => api.integrations(owner), [api, owner]));
  const action = useAction();

  const connect = (provider: IntegrationProvider) =>
    action.run(async () => {
      const { redirect_url } = await api.connect(owner, provider);
      const url = safeRedirect(redirect_url);
      if (!url) throw new ApiError("bad_redirect");
      props.navigate(url);
    });

  const disconnect = (provider: IntegrationProvider) =>
    action.run(async () => {
      await api.disconnect(owner, provider);
      await reload();
    });

  return (
    <>
      <div className="row between">
        <p className="hint">{owner === "me" ? t.calendarAbout : t.teamAbout}</p>
        <button type="button" data-action="refresh" onClick={reload}>
          {t.refresh}
        </button>
      </div>
      <Failure t={t} code={error} onRetry={reload} />
      <Failure t={t} code={action.error} />
      {!data && !error && <p className="hint">{t.loading}</p>}
      {data && (
        <ul className="rows">
          {PROVIDERS[owner].map((provider) => {
            const found = data.items.find((item) => item.provider === provider);
            return (
              <li key={provider} className="card" data-provider={provider}>
                <strong>{t[`provider_${provider}`]}</strong>
                <span className="hint">{t[`connection_${found?.status ?? "none"}`]}</span>
                <div className="row">
                  <button
                    type="button"
                    data-action="connect"
                    disabled={action.busy}
                    onClick={() => connect(provider)}
                  >
                    {found ? t.reconnect : t.connect}
                  </button>
                  {found && (
                    <button
                      type="button"
                      data-action="disconnect"
                      disabled={action.busy}
                      onClick={() => disconnect(provider)}
                    >
                      {t.disconnect}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {owner === "company" && (
        <ul className="rows">
          {PLANNED.map((name) => (
            <li key={name} className="card" data-planned={name}>
              <strong>{name}</strong>
              <span className="hint">{t.planned}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
