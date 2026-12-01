// Magic-link sign-in (D-036, D-044): ask for a link; the link opens here and needs a click.
// Single sign-on (D-077, D-081): started here, finished when the provider sends the browser back.
import type { AuthToken } from "@ignis/contracts";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Api, ApiError, safeRedirect } from "../api.ts";
import { useAction } from "../hooks.ts";
import { Failure, Field } from "../parts.tsx";
import { forgetFlow, readFlow, type SsoReturned, saveFlow } from "../sso.ts";
import type { Text } from "../text.ts";

export function RequestLink(props: {
  api: Api;
  t: Text;
  navigate: (url: string) => void;
  demoLogin?: boolean;
  onSignedIn?: (session: AuthToken) => void;
}) {
  const { api, t } = props;
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [missing, setMissing] = useState(false);
  const { busy, error, run } = useAction();
  const [demoEmail, setDemoEmail] = useState("usr_ana@dev.invalid");
  const [demoPassword, setDemoPassword] = useState("");
  const demo = useAction();
  const required = error === "sso_required";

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

  const submitDemo = (event: FormEvent) => {
    event.preventDefault();
    const onSignedIn = props.onSignedIn;
    if (!onSignedIn || !demoEmail.trim() || !demoPassword) return;
    demo.run(async () => {
      onSignedIn(await api.demoSignIn(demoEmail.trim(), demoPassword));
    });
  };

  const sso = () => {
    setMissing(!email.trim());
    if (!email.trim()) return;
    setSent(false);
    run(async () => {
      const { redirect_url, flow_secret } = await api.ssoStart(email.trim());
      const url = safeRedirect(redirect_url);
      if (!url) throw new ApiError("bad_redirect");
      if (!saveFlow(flow_secret)) throw new ApiError("storage_unavailable");
      props.navigate(url);
    });
  };

  return (
    <>
      <form className="card" data-form="link" onSubmit={submit} noValidate>
        <h2>{t.signInTitle}</h2>
        <p>{t.signInIntro}</p>
        <Field label={t.email} name="email" type="email" value={email} onChange={setEmail} />
        {missing && <p role="alert">{t.missingEmail}</p>}
        <Failure t={t} code={error} />
        {/* The same for every address of such a company (D-089). */}
        {required && <p className="hint">{t.ssoClosedAccount}</p>}
        <button type="submit" className={required ? undefined : "primary"} disabled={busy}>
          {t.sendLink}
        </button>
        {/* Offered always: a company may have SSO without requiring it. */}
        <button
          type="button"
          className={required ? "primary" : undefined}
          data-action="sso"
          disabled={busy}
          onClick={sso}
        >
          {t.ssoSignIn}
        </button>
        {/* The same whether or not the address has an account. */}
        <output className="hint">{sent ? t.linkSent : ""}</output>
      </form>
      {props.demoLogin && props.onSignedIn && (
        <form className="card" data-form="demo-login" onSubmit={submitDemo} noValidate>
          <h2>{t.demoSignInTitle}</h2>
          <p>{t.demoSignInIntro}</p>
          <Field
            label={t.email}
            name="demoEmail"
            type="email"
            value={demoEmail}
            onChange={setDemoEmail}
          />
          <Field
            label={t.demoPassword}
            name="demoPassword"
            type="password"
            value={demoPassword}
            onChange={setDemoPassword}
          />
          <Failure t={t} code={demo.error} />
          <button
            type="submit"
            className="primary"
            disabled={demo.busy || !demoEmail.trim() || !demoPassword}
          >
            {t.demoSignInAction}
          </button>
        </form>
      )}
    </>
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

/**
 * Back from the identity provider: the code is exchanged once, and only by the browser that holds
 * the flow secret of the start (D-081). Anything else means starting again.
 */
export function SsoReturn(props: {
  api: Api;
  t: Text;
  returned: SsoReturned;
  onSignedIn: (session: AuthToken) => void;
  onStartAgain: () => void;
}) {
  const { api, t, returned, onSignedIn } = props;
  const [problem, setProblem] = useState<"ssoMissing" | "ssoRefused" | null>(null);
  // The server spends the flow at the first request: a second one would only be refused.
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    const { code, state } = returned;
    const flow = readFlow();
    if (!code || !state) {
      forgetFlow();
      return setProblem("ssoRefused");
    }
    if (!flow) return setProblem("ssoMissing");
    api.ssoExchange(code, state, flow).then(
      (session) => {
        forgetFlow();
        onSignedIn(session);
      },
      () => {
        forgetFlow();
        setProblem("ssoRefused");
      },
    );
  }, [api, returned, onSignedIn]);

  return (
    <section className="card">
      <h2>{t.ssoTitle}</h2>
      {!problem && <p className="hint">{t.ssoFinishing}</p>}
      {problem && (
        <>
          <p role="alert">{t[problem]}</p>
          <button
            type="button"
            className="primary"
            data-action="sso-again"
            onClick={props.onStartAgain}
          >
            {t.ssoAgain}
          </button>
        </>
      )}
    </section>
  );
}
