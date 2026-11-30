// The home view around Start: what to know first, the next meeting, what came of the last one,
// the week and practice. Words and counts only: nothing here grades the person.
import type { Digest } from "@ignis/contracts";
import { useEffect, useState } from "react";
import type { IgnisBridge } from "../bridge.ts";
import type { Messages, UiLanguage } from "../i18n/index.ts";

export function Welcome(props: { messages: Messages; onDone: () => void }) {
  const { messages: t } = props;
  return (
    <section className="card feature" data-testid="welcome">
      <h2>{t.welcomeTitle}</h2>
      <p>{t.welcomeMic}</p>
      <p>{t.welcomeCall}</p>
      <p>{t.welcomeYours}</p>
      <div className="row">
        <button type="button" className="primary" data-action="welcome" onClick={props.onDone}>
          {t.welcomeDone}
        </button>
      </div>
    </section>
  );
}

/** Nothing is shown without a calendar, without a meeting or when it cannot be read. */
export function NextMeetingCard(props: {
  bridge: IgnisBridge;
  messages: Messages;
  language: UiLanguage;
}) {
  const { bridge, messages: t, language } = props;
  const [startsAt, setStartsAt] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    bridge.nextMeeting().then(
      (next) => live && setStartsAt(next.starts_at),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [bridge]);

  if (startsAt === null) return null;
  const at = new Intl.DateTimeFormat(language, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(startsAt));
  return (
    <section className="card feature next" data-testid="next-meeting">
      <p className="caption">{t.nextMeeting}</p>
      <p className="figure">{at}</p>
    </section>
  );
}

export function EndedCard(props: { messages: Messages; onReport: () => void }) {
  const { messages: t } = props;
  return (
    <section className="card feature" data-testid="ended">
      <h2>{t.endedTitle}</h2>
      <p>{t.endedAbout}</p>
      <div className="row">
        <button type="button" className="primary" data-action="see-report" onClick={props.onReport}>
          {t.endedSee}
        </button>
      </div>
    </section>
  );
}

export function WeekAndPractice(props: {
  messages: Messages;
  digest: Digest | null;
  onWeek: () => void;
  onPractice: () => void;
}) {
  const { messages: t, digest } = props;
  return (
    <>
      {digest !== null && digest.meetings > 0 && (
        <section className="card" data-testid="week">
          <h3>{t.viewDigest}</h3>
          <p>{t.digestMeetings.replace("{n}", () => String(digest.meetings))}</p>
          {digest.words_needed.length > 0 && (
            <p className="hint">{digest.words_needed.map((w) => w.expression).join(", ")}</p>
          )}
          <div className="row">
            <button type="button" data-action="see-week" onClick={props.onWeek}>
              {t.open}
            </button>
          </div>
        </section>
      )}
      <section className="card">
        <h3>{t.practiceTitle}</h3>
        <p className="hint">{t.practiceAbout}</p>
        <div className="row">
          <button type="button" data-action="go-practice" onClick={props.onPractice}>
            {t.open}
          </button>
        </div>
      </section>
    </>
  );
}
