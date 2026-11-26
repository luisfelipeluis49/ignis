import { preferredLanguage, UI_LANGUAGES, type UiLanguage } from "@ignis/ui";
import { useEffect, useMemo, useState } from "react";
import { createApi } from "./api.ts";
import type { OpenRoomSocket } from "./room.ts";
import { Home } from "./screens/Home.tsx";
import { ConfirmLink, RequestLink, SessionCode } from "./screens/SignIn.tsx";
import type { SessionStore } from "./session.ts";
import { TEXT } from "./text.ts";
import type { VoiceDevices } from "./voice.ts";

export interface AppProps {
  apiUrl: string;
  session: SessionStore;
  /** The token of the emailed link, already removed from the address. */
  linkToken: string | null;
  /** From a room's join link, also across signing in. */
  joinCode?: string | null;
  /** How a joined phone opens the stream; the browser's WebSocket unless given. */
  openRoomSocket?: OpenRoomSocket;
  /** The microphone and socket of voice enrolment; the browser's unless given. */
  voiceDevices?: VoiceDevices;
  navigate: (url: string) => void;
  fetch?: typeof fetch;
  language?: UiLanguage;
}

type Screen =
  | { name: "confirm"; token: string }
  | { name: "code"; code: string }
  | { name: "home" }
  | { name: "request" };

export function App(props: AppProps) {
  const { session, linkToken } = props;
  const [screen, setScreen] = useState<Screen>(() => {
    if (linkToken) return { name: "confirm", token: linkToken };
    return { name: session.token() ? "home" : "request" };
  });
  const [language, setLanguage] = useState<UiLanguage>(
    () => props.language ?? preferredLanguage(navigator.languages),
  );
  const t = TEXT[language];

  // A second link opened in the same tab arrives without a reload.
  useEffect(() => {
    if (linkToken) setScreen({ name: "confirm", token: linkToken });
  }, [linkToken]);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const api = useMemo(
    () =>
      createApi({
        base: props.apiUrl,
        session,
        ...(props.fetch ? { fetch: props.fetch } : {}),
        onSignedOut: () => {
          session.clear();
          setScreen({ name: "request" });
        },
      }),
    [props.apiUrl, props.fetch, session],
  );

  return (
    <main className="app">
      <header className="row between">
        <h1>Ignis</h1>
        <select
          aria-label={t.languageSwitch}
          name="ui_language"
          value={language}
          onChange={(event) => setLanguage(event.target.value as UiLanguage)}
        >
          {UI_LANGUAGES.map((code) => (
            <option key={code} value={code}>
              {TEXT[code].languageName}
            </option>
          ))}
        </select>
      </header>
      {screen.name === "request" && <RequestLink api={api} t={t} />}
      {screen.name === "confirm" && (
        <ConfirmLink
          key={screen.token}
          api={api}
          t={t}
          token={screen.token}
          onSignedIn={(signedIn) => {
            session.save(signedIn);
            setScreen({ name: "code", code: signedIn.token });
          }}
          onGiveUp={() => setScreen({ name: "request" })}
        />
      )}
      {screen.name === "code" && (
        <SessionCode t={t} code={screen.code} onContinue={() => setScreen({ name: "home" })} />
      )}
      {screen.name === "home" && (
        <Home
          api={api}
          t={t}
          navigate={props.navigate}
          joinCode={props.joinCode ?? null}
          openRoomSocket={props.openRoomSocket}
          voiceDevices={props.voiceDevices}
          token={session.token}
          onSignOut={() => {
            session.clear();
            setScreen({ name: "request" });
          }}
        />
      )}
    </main>
  );
}
