// Single sign-on settings (admins of Enterprise companies, D-077). The set-up link opens the
// identity service's pages to whoever holds it: it is followed at once, never shown or kept.
import type { CompanySso } from "@ignis/contracts";
import { type FormEvent, useCallback, useState } from "react";
import { type Api, ApiError, safeRedirect } from "../api.ts";
import { useAction, useLoad } from "../hooks.ts";
import { Failure } from "../parts.tsx";
import { fill, type Text } from "../text.ts";

function Form(props: { api: Api; t: Text; initial: CompanySso; navigate: (url: string) => void }) {
  const { api, t } = props;
  const [saved, setSaved] = useState(props.initial);
  const [required, setRequired] = useState(props.initial.required);
  const [done, setDone] = useState(false);
  const saving = useAction();
  const linking = useAction();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setDone(false);
    saving.run(async () => {
      const next = await api.saveSso(required);
      setSaved(next);
      setRequired(next.required);
      setDone(true);
    });
  };

  const setUp = () =>
    linking.run(async () => {
      const url = safeRedirect((await api.ssoPortalLink()).url);
      if (!url) throw new ApiError("bad_redirect");
      props.navigate(url);
    });

  return (
    <form className="card" data-form="sso" onSubmit={submit}>
      <h2>{t.nav_sso}</h2>
      <p data-testid="sso-status">{t[`sso_${saved.status}`]}</p>
      <p className="hint">
        {saved.domains.length
          ? fill(t.ssoDomains, "domains", saved.domains.join(", "))
          : t.ssoNoDomains}
      </p>
      <button type="button" data-action="portal" disabled={linking.busy} onClick={setUp}>
        {t.ssoSetUp}
      </button>
      <Failure t={t} code={linking.error} />
      <label className="check">
        <input
          type="checkbox"
          name="required"
          checked={required}
          // Not before it works; turning it off is always possible.
          disabled={saved.status !== "active" && !saved.required}
          onChange={(event) => setRequired(event.target.checked)}
        />
        {t.ssoRequire}
      </label>
      <p className="hint">{t.ssoRequireAbout}</p>
      <p className="hint">{t.ssoIdentityAdmins}</p>
      <Failure t={t} code={saving.error} />
      <button type="submit" className="primary" disabled={saving.busy}>
        {t.save}
      </button>
      <output className="hint">{done ? t.saved : ""}</output>
    </form>
  );
}

export function Sso(props: { api: Api; t: Text; navigate: (url: string) => void }) {
  const { api, t } = props;
  const { data, error, reload } = useLoad(useCallback(() => api.sso(), [api]));
  return (
    <>
      <Failure t={t} code={error} onRetry={reload} />
      {!data && !error && <p className="hint">{t.loading}</p>}
      {data && <Form api={api} t={t} initial={data} navigate={props.navigate} />}
    </>
  );
}
