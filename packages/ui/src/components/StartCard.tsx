import { useState } from "react";
import type { DetectedCall, StartRequest } from "../bridge.ts";
import type { Messages, UiLanguage } from "../i18n/index.ts";
import { ChatNotice } from "./ChatNotice.tsx";

/**
 * Starting is always the person's click. With a detected call this is the offer: it asks for the
 * cross-language mark first (F1). Without one, the person may start by hand. The parent gives it a
 * new key for each call, so a mark never carries over to another meeting. Where the company makes
 * the chat notice mandatory, the notice is here too and Start waits for the tick (D-046).
 */
export function StartCard(props: {
  messages: Messages;
  language: UiLanguage;
  noticeRequired: boolean;
  /** The person shares their words as text, or it cannot be told: the notice says it (D-087). */
  sharing: boolean;
  /** The call being offered, or null for a start by hand. */
  offer: DetectedCall | null;
  busy: boolean;
  systemAudio: boolean;
  onSystemAudio: (value: boolean) => void;
  onStart: (request: StartRequest, posted: boolean) => void;
  onDismiss: () => void;
}) {
  const { messages: t, offer } = props;
  const [crossLanguage, setCrossLanguage] = useState(false);
  /** The wording ticked as posted: the tick of one says nothing of the other (D-087). */
  const [postedFor, setPostedFor] = useState<boolean | null>(null);
  const posted = postedFor === props.sharing;
  const app = offer?.app;
  const title = !offer
    ? t.startTitle
    : app
      ? t.offerTitleApp.replace("{app}", () => app)
      : t.offerTitle;

  const card = (
    <section className={offer ? "card offer" : "card"}>
      <h2>{title}</h2>
      {offer && <p>{t.offerAsk}</p>}
      <label className="check">
        <input
          type="checkbox"
          name="cross_language"
          checked={crossLanguage}
          onChange={(event) => setCrossLanguage(event.target.checked)}
        />
        {t.crossLanguage}
      </label>
      <label className="check">
        <input
          type="checkbox"
          name="system_audio"
          checked={props.systemAudio}
          onChange={(event) => props.onSystemAudio(event.target.checked)}
        />
        {t.systemAudio}
      </label>
      <p className="hint">{t.micAlways}</p>
      {props.noticeRequired && (
        <label className="check">
          <input
            type="checkbox"
            name="notice_posted"
            checked={posted}
            onChange={(event) => setPostedFor(event.target.checked ? props.sharing : null)}
          />
          {t.noticePosted}
        </label>
      )}
      <div className="row">
        <button
          type="button"
          className="primary"
          data-action="start"
          disabled={
            props.busy || (offer !== null && !crossLanguage) || (props.noticeRequired && !posted)
          }
          onClick={() =>
            props.onStart(
              {
                cross_language: crossLanguage,
                sources: props.systemAudio ? ["mic", "system"] : ["mic"],
              },
              posted,
            )
          }
        >
          {t.start}
        </button>
        {offer && (
          <button type="button" data-action="not-now" onClick={props.onDismiss}>
            {t.notNow}
          </button>
        )}
      </div>
    </section>
  );

  return (
    <>
      {props.noticeRequired && <ChatNotice language={props.language} sharing={props.sharing} />}
      {card}
    </>
  );
}
