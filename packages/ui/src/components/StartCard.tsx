import { useState } from "react";
import type { DetectedCall, StartRequest } from "../bridge.ts";
import type { Messages } from "../i18n/index.ts";

/**
 * Starting is always the person's click. With a detected call this is the offer: it asks for the
 * cross-language mark first (F1). Without one, the person may start by hand. The parent gives it a
 * new key for each call, so a mark never carries over to another meeting.
 */
export function StartCard(props: {
  messages: Messages;
  /** The call being offered, or null for a start by hand. */
  offer: DetectedCall | null;
  busy: boolean;
  systemAudio: boolean;
  onSystemAudio: (value: boolean) => void;
  onStart: (request: StartRequest) => void;
  onDismiss: () => void;
}) {
  const { messages: t, offer } = props;
  const [crossLanguage, setCrossLanguage] = useState(false);
  const app = offer?.app;
  const title = !offer
    ? t.startTitle
    : app
      ? t.offerTitleApp.replace("{app}", () => app)
      : t.offerTitle;

  return (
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
      <div className="row">
        <button
          type="button"
          className="primary"
          data-action="start"
          disabled={props.busy || (offer !== null && !crossLanguage)}
          onClick={() =>
            props.onStart({
              cross_language: crossLanguage,
              sources: props.systemAudio ? ["mic", "system"] : ["mic"],
            })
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
}
