// The small panel: sign-in, start and stop, the badge, cards, the chat notice, the transcript and
// practice.
import { useEffect, useState } from "react";
import type { IgnisBridge } from "./bridge.ts";
import { BrandMark } from "./components/BrandMark.tsx";
import { Cards } from "./components/Cards.tsx";
import { ChatNotice } from "./components/ChatNotice.tsx";
import { EndedCard, NextMeetingCard, WeekAndPractice, Welcome } from "./components/HomeCards.tsx";
import { MyProfile } from "./components/MyProfile.tsx";
import { OnBadge } from "./components/OnBadge.tsx";
import { EarSwitch, PracticeRunning, PracticeStart } from "./components/Practice.tsx";
import { ReviewView, type View, Views } from "./components/Review.tsx";
import { ShareSwitch } from "./components/ShareSwitch.tsx";
import { SignIn } from "./components/SignIn.tsx";
import { StartCard } from "./components/StartCard.tsx";
import { Transcript } from "./components/Transcript.tsx";
import {
  errorText,
  MESSAGES,
  preferredLanguage,
  UI_LANGUAGES,
  type UiLanguage,
} from "./i18n/index.ts";
import { usePanel } from "./use-panel.ts";
import { useReview } from "./use-review.ts";

export function Panel(props: {
  bridge: IgnisBridge;
  demo?: boolean;
  language?: UiLanguage;
  /** Cards have a window of their own (the desktop app, D-134): the panel draws none. */
  floatingCards?: boolean;
}) {
  const panel = usePanel(props.bridge);
  const { state, pending } = panel;
  // Not remembered: the webview stores nothing.
  const [language, setLanguage] = useState<UiLanguage>(
    () => props.language ?? preferredLanguage(navigator.languages),
  );
  const [systemAudio, setSystemAudio] = useState(true);
  const t = MESSAGES[language];
  const idle = state.capture.phase === "idle";
  const offer = state.offerDismissed ? null : state.call;
  const review = useReview(props.bridge, state.signedIn === true, state.capture.phase);
  const [view, setView] = useState<View>("home");
  // An offer to start is never left behind another view, and neither is a meeting. After a
  // practice the panel stays there, so that another can start at once.
  const offered = offer !== null;
  const practising = !idle && state.capture.practice === true;
  useEffect(() => {
    if (practising && state.signedIn === true) setView("practice");
    else if (offered || !idle || state.signedIn !== true) setView("home");
  }, [offered, idle, practising, state.signedIn]);
  const home = !idle || view === "home";
  const meeting = !idle && !practising;
  const ear = <EarSwitch messages={t} on={state.sayAskedWords} onChange={panel.setSayAskedWords} />;

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  return (
    <main className="panel">
      <header className="bar">
        {/* The company's mark beside the product's name (D-100). */}
        <h1 className="brand">
          <BrandMark alt="" dark />
          Ignis
        </h1>
        <select
          aria-label={t.languageSwitch}
          value={language}
          onChange={(event) => setLanguage(event.target.value as UiLanguage)}
        >
          {UI_LANGUAGES.map((code) => (
            <option key={code} value={code}>
              {MESSAGES[code].languageName}
            </option>
          ))}
        </select>
      </header>
      {props.demo && <p className="warning">{t.demo}</p>}

      {/* Outside every other condition: whenever something is captured, it shows. */}
      <div className="top">
        <OnBadge
          messages={t}
          capture={state.capture}
          stopping={pending.has("stop") || state.capture.phase === "stopping"}
          onStop={panel.stop}
        />
        {meeting && (
          <ShareSwitch messages={t} on={state.screenSharing} onChange={panel.setScreenSharing} />
        )}
        {meeting && !props.floatingCards && (
          <Cards
            messages={t}
            cards={state.cards}
            suggestions={state.suggestions}
            onAnswer={panel.feedback}
          />
        )}
      </div>

      {state.error && (
        <div className="error" role="alert">
          <p>{errorText(t, state.error)}</p>
          <button
            type="button"
            onClick={state.signedIn === null ? panel.reconnect : panel.dismissError}
          >
            {state.signedIn === null ? t.retry : t.dismiss}
          </button>
        </div>
      )}
      {state.endedWithCall && idle && <output className="hint">{t.endedWithCall}</output>}

      {state.signedIn === null && !state.error && <p className="hint">{t.loading}</p>}
      {state.signedIn === false && (
        <SignIn
          messages={t}
          findsServer={state.findsServer}
          busy={pending.has("signIn") || pending.has("link")}
          onSignIn={panel.signIn}
          linkSent={panel.linkSent}
          onLink={panel.requestSignInLink}
        />
      )}

      {/* Unmounted while capturing, and keyed by the call: a mark is for one meeting. */}
      {state.signedIn && idle && <Views messages={t} view={view} onView={setView} />}
      {practising && (
        <PracticeRunning
          messages={t}
          active={state.capture.phase === "active"}
          speaking={state.speaking}
        />
      )}
      {state.signedIn && idle && view === "practice" && (
        <PracticeStart
          messages={t}
          again={state.practised}
          busy={pending.has("start")}
          onStart={panel.practice}
        />
      )}
      {state.signedIn && idle && view === "profile" && (
        <MyProfile bridge={props.bridge} messages={t} />
      )}
      {state.signedIn && !home && view !== "practice" && view !== "profile" && (
        <ReviewView messages={t} language={language} view={view} review={review} />
      )}

      {state.signedIn && idle && home && (
        <>
          {state.welcome && <Welcome messages={t} onDone={panel.dismissWelcome} />}
          {state.meetingEnded && !offer && (
            <EndedCard
              messages={t}
              onReport={() => {
                panel.seenEnded();
                setView("reports");
              }}
            />
          )}
          {!offer && <NextMeetingCard bridge={props.bridge} messages={t} language={language} />}
          <StartCard
            key={state.call ? "call" : "manual"}
            messages={t}
            language={language}
            noticeRequired={state.noticeRequired}
            sharing={state.sharing}
            offer={offer}
            busy={pending.has("start")}
            systemAudio={systemAudio}
            onSystemAudio={setSystemAudio}
            onStart={panel.start}
            onDismiss={panel.dismissOffer}
          />
          {ear}
          <ShareSwitch messages={t} on={state.screenSharing} onChange={panel.setScreenSharing} />
          {!offer && (
            <WeekAndPractice
              messages={t}
              digest={review.digest.data}
              onWeek={() => setView("digest")}
              onPractice={() => setView("practice")}
            />
          )}
          <footer>
            <span className="hint">{state.serverUrl}</span>
            <button
              type="button"
              data-action="sign-out"
              disabled={pending.has("signOut")}
              onClick={panel.signOut}
            >
              {t.signOut}
            </button>
          </footer>
        </>
      )}

      {meeting && (
        <>
          {ear}
          <ChatNotice language={language} sharing={state.sharing} />
          {/* The transcript is private too: not on a shared screen (D-135). */}
          {!state.screenSharing && <Transcript messages={t} lines={state.lines} />}
        </>
      )}
    </main>
  );
}
