import type { AuthToken } from "@ignis/contracts";
import { BrandMark, preferredLanguage, UI_LANGUAGES, type UiLanguage } from "@ignis/ui";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { createApi, safeRedirect } from "./api.ts";
import { createServerFinder, type DirectoryConfig } from "./directory.ts";
import { forgetJobId } from "./job.ts";
import type { PracticeDevices } from "./practice.ts";
import type { OpenRoomSocket } from "./room.ts";
import { MyData } from "./screens/MyData.tsx";
import { ConfirmLink, RequestLink, SessionCode, SsoReturn } from "./screens/SignIn.tsx";
import type { SessionStore } from "./session.ts";
import type { SsoReturned } from "./sso.ts";
import { TEXT } from "./text.ts";
import type { VoiceDevices } from "./voice.ts";

const Home = lazy(() => import("./screens/Home.tsx").then((m) => ({ default: m.Home })));

export interface AppProps {
  apiUrl: string;
  /** The region directory (D-095), asked before a sign-in. Without one, `apiUrl` is used. */
  directory?: DirectoryConfig | null;
  session: SessionStore;
  /** The token of the emailed link, already removed from the address. */
  linkToken: string | null;
  /** That link is a deactivated person's data link (D-089). */
  linkForData?: boolean;
  /** What the identity provider sent back, already removed from the address. */
  ssoReturned?: SsoReturned | null;
  /** The privacy page (VITE_PRIVACY_URL). Without one, no link is shown. */
  privacyUrl?: string;
  /** From a room's join link, also across signing in. */
  joinCode?: string | null;
  /** How a joined phone opens the stream; the browser's WebSocket unless given. */
  openRoomSocket?: OpenRoomSocket;
  /** The microphone and socket of voice enrolment; the browser's unless given. */
  voiceDevices?: VoiceDevices;
  /** The microphone, speaker and socket of practice; the browser's unless given. */
  practiceDevices?: PracticeDevices;
  navigate: (url: string) => void;
  fetch?: typeof fetch;
  language?: UiLanguage;
  demoLogin?: boolean;
}

type Screen =
  | { name: "confirm"; token: string }
  | { name: "sso"; returned: SsoReturned }
  | { name: "code"; code: string }
  | { name: "home" }
  /** A deactivated person's session: deleting their data and nothing else (D-092). */
  | { name: "data" }
  | { name: "request" };

export function App(props: AppProps) {
  const { session, linkToken } = props;
  const [screen, setScreen] = useState<Screen>(() => {
    if (linkToken) return { name: "confirm", token: linkToken };
    if (props.ssoReturned) return { name: "sso", returned: props.ssoReturned };
    if (!session.token()) return { name: "request" };
    return { name: session.dataOnly() ? "data" : "home" };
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
        // Only sign-in requests: what an emailed link or a provider brings back stays at `apiUrl`.
        serverFor: createServerFinder(props.apiUrl, props.directory ?? null, props.fetch),
        session,
        ...(props.fetch ? { fetch: props.fetch } : {}),
        onSignedOut: () => {
          session.clear();
          setScreen({ name: "request" });
        },
      }),
    [props.apiUrl, props.directory, props.fetch, session],
  );

  const privacy = props.privacyUrl ? safeRedirect(props.privacyUrl) : null;
  const forData = props.linkForData === true;
  const signedIn = useCallback(
    (token: AuthToken) => {
      session.save(token);
      setScreen({ name: "code", code: token.token });
    },
    [session],
  );
  // No code for the desktop app: this session opens the data page only.
  const signedInForData = useCallback(
    (token: AuthToken) => {
      // An export notice's job is not opened there (D-092).
      forgetJobId();
      session.save(token, true);
      setScreen({ name: "data" });
    },
    [session],
  );
  // Before there is a session: the company's logo, above the product's name.
  const signingIn = screen.name === "request" || screen.name === "confirm" || screen.name === "sso";
  const signOut = () => {
    if (session.token()) void api.signOut().catch(() => {});
    forgetJobId();
    session.clear();
    setScreen({ name: "request" });
  };

  return (
    <main className={signingIn ? "app signing" : screen.name === "home" ? "app shell" : "app"}>
      {signingIn && (
        <p className="logo">
          <BrandMark alt="" dark />
          IgnisTalks
        </p>
      )}
      {signingIn && <p className="tagline">{t.tagline}</p>}
      <header className="bar row between">
        <h1 className="brand">
          {/* Not under the company's name, which has the mark already. */}
          {!signingIn && <BrandMark alt="" dark />}
          Ignis
        </h1>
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
      {screen.name === "request" && (
        <RequestLink
          api={api}
          t={t}
          navigate={props.navigate}
          demoLogin={props.demoLogin ?? import.meta.env.VITE_DEMO_LOGIN === "true"}
          onSignedIn={signedIn}
        />
      )}
      {screen.name === "sso" && (
        <SsoReturn
          api={api}
          t={t}
          returned={screen.returned}
          onSignedIn={signedIn}
          onStartAgain={() => setScreen({ name: "request" })}
        />
      )}
      {screen.name === "confirm" && (
        <ConfirmLink
          key={screen.token}
          api={api}
          t={t}
          token={screen.token}
          onSignedIn={forData ? signedInForData : signedIn}
          onGiveUp={() => setScreen({ name: "request" })}
        />
      )}
      {screen.name === "code" && (
        <SessionCode t={t} code={screen.code} onContinue={() => setScreen({ name: "home" })} />
      )}
      {screen.name === "home" && (
        <Suspense fallback={<p className="hint">{t.loading}</p>}>
          <Home
            api={api}
            t={t}
            navigate={props.navigate}
            joinCode={props.joinCode ?? null}
            openRoomSocket={props.openRoomSocket}
            voiceDevices={props.voiceDevices}
            practiceDevices={props.practiceDevices}
            token={session.token}
            language={language}
            onSignOut={signOut}
          />
        </Suspense>
      )}
      {screen.name === "data" && (
        <>
          <section className="card">
            <h2>{t.closedTitle}</h2>
            <p>{t.closedAbout}</p>
            <button type="button" data-action="sign-out" onClick={signOut}>
              {t.signOut}
            </button>
          </section>
          {/* No profile is readable, so the job ids are kept under one name for the tab. */}
          <MyData api={api} t={t} userId="closed" navigate={props.navigate} deleteOnly />
        </>
      )}
      {privacy && (
        <footer>
          <a href={privacy} target="_blank" rel="noopener noreferrer">
            {t.privacyLink}
          </a>
        </footer>
      )}
    </main>
  );
}
