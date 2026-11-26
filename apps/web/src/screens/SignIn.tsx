// Magic-link sign-in (D-036, D-044): ask for a link; the link opens here and needs a click.
import type { AuthToken } from "@ignis/contracts";
import { type FormEvent, useState } from "react";
import type { Api } from "../api.ts";
import { useAction } from "../hooks.ts";
import { Failure, Field } from "../parts.tsx";
import type { Text } from "../text.ts";

export function RequestLink(props: { api: Api; t: Text }) {
  const { api, t } = props;
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [missing, setMissing] = useState(false);
  const { busy, error, run } = useAction();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setMissing(!email.trim());
    if (!email.trim()) return;
    setSent(false);
    run(async () => {
      await api.requestLink(email.trim());
      setSent(true);
    });
  };

  return (
    <form className="card" data-form="link" onSubmit={submit} noValidate>
      <h2>{t.signInTitle}</h2>
      <p>{t.signInIntro}</p>
      <Field label={t.email} name="email" type="email" value={email} onChange={setEmail} />
      {missing && <p role="alert">{t.missingEmail}</p>}
      <Failure t={t} code={error} />
      <button type="submit" className="primary" disabled={busy}>
        {t.sendLink}
      </button>
      {/* The same whether or not the address has an account. */}
      <output className="hint">{sent ? t.linkSent : ""}</output>
    </form>
  );
}

/** The link's token is exchanged on the person's click only, so that a mail scanner cannot. */
export function ConfirmLink(props: {
  api: Api;
  t: Text;
  token: string;
  onSignedIn: (session: AuthToken) => void;
  onGiveUp: () => void;
}) {
  const { api, t } = props;
  const { busy, error, run } = useAction();

  return (
    <section className="card">
      <h2>{t.confirmTitle}</h2>
      <p>{t.confirmAbout}</p>
      <Failure t={t} code={error} />
      <button
        type="button"
        className="primary"
        data-action="confirm"
        disabled={busy}
        onClick={() => run(async () => props.onSignedIn(await api.exchange(props.token)))}
      >
        {t.confirm}
      </button>
      {error && (
        <button type="button" data-action="other-link" onClick={props.onGiveUp}>
          {t.otherLink}
        </button>
      )}
    </section>
  );
}

/** The session code for the desktop app (D-044). */
export function SessionCode(props: { t: Text; code: string; onContinue: () => void }) {
  const { t, code } = props;
  const [result, setResult] = useState<"copied" | "copyFailed" | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setResult("copied");
    } catch {
      setResult("copyFailed");
    }
  };

  return (
    <section className="card">
      <h2>{t.codeTitle}</h2>
      <p>{t.codeAbout}</p>
      <label>
        {t.codeLabel}
        <textarea name="code" readOnly rows={4} value={code} spellCheck={false} />
      </label>
      <div className="row">
        <button type="button" data-action="copy" onClick={copy}>
          {t.copy}
        </button>
        <output className="hint">{result ? t[result] : ""}</output>
      </div>
      <button type="button" className="primary" data-action="continue" onClick={props.onContinue}>
        {t.continue}
      </button>
    </section>
  );
}
