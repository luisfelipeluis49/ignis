import { type FormEvent, useState } from "react";
import type { SignInLinkRequest, SignInRequest } from "../bridge.ts";
import type { Messages } from "../i18n/index.ts";

function isHttpUrl(text: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(text).protocol);
  } catch {
    return false;
  }
}

export function SignIn(props: {
  messages: Messages;
  busy: boolean;
  onSignIn: (request: SignInRequest) => void;
  /** The server took the request: it says nothing about the address. */
  linkSent: boolean;
  onLink: (request: SignInLinkRequest) => void;
}) {
  const { messages: t } = props;
  const [server, setServer] = useState("");
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState<"badURL" | "missingToken" | "missingEmail" | null>(null);

  const link = () => {
    const request = { server_url: server.trim(), email: email.trim() };
    if (!isHttpUrl(request.server_url)) return setProblem("badURL");
    if (!request.email) return setProblem("missingEmail");
    setProblem(null);
    props.onLink(request);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const request = { server_url: server.trim(), token: token.trim() };
    if (!isHttpUrl(request.server_url)) return setProblem("badURL");
    if (!request.token) return setProblem("missingToken");
    setProblem(null);
    props.onSignIn(request);
  };

  return (
    <form className="card" onSubmit={submit} noValidate autoComplete="off">
      <h2>{t.signInTitle}</h2>
      <label>
        {t.serverUrl}
        <input
          name="server"
          type="url"
          value={server}
          placeholder="https://"
          spellCheck={false}
          onChange={(event) => setServer(event.target.value)}
        />
      </label>
      <label>
        {t.email}
        <input
          name="email"
          type="email"
          value={email}
          spellCheck={false}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <button type="button" data-action="send-link" disabled={props.busy} onClick={link}>
        {t.sendLink}
      </button>
      <output className="hint">{props.linkSent ? t.linkSent : ""}</output>
      <p className="hint">{t.tokenHint}</p>
      <label>
        {t.token}
        <input
          name="token"
          type="password"
          value={token}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setToken(event.target.value)}
        />
      </label>
      {problem && <p role="alert">{t[problem]}</p>}
      <button type="submit" className="primary" disabled={props.busy}>
        {t.signIn}
      </button>
    </form>
  );
}
