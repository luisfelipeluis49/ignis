import { type FormEvent, useState } from "react";
import type { SignInRequest } from "../bridge.ts";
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
}) {
  const { messages: t } = props;
  const [server, setServer] = useState("");
  const [token, setToken] = useState("");
  const [problem, setProblem] = useState<"badURL" | "missingToken" | null>(null);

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
