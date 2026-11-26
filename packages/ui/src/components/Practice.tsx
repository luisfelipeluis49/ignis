// The practice screen (F11, 7.5) and the switch for asked words (7.8, D-032). While a practice
// runs there are no hints, no transcript and no judgement of what was said: only who is speaking.
import type { Messages } from "../i18n/index.ts";

export function PracticeStart(props: {
  messages: Messages;
  /** One has ended since the panel opened. */
  again: boolean;
  busy: boolean;
  onStart: () => void;
}) {
  const { messages: t } = props;
  return (
    <section className="card">
      <h2>{t.practiceTitle}</h2>
      {props.again && <output className="hint">{t.practiceEnded}</output>}
      <p>{t.practiceAbout}</p>
      <div className="row">
        <button
          type="button"
          className="primary"
          data-action="practice"
          disabled={props.busy}
          onClick={props.onStart}
        >
          {props.again ? t.practiceAgain : t.practiceStart}
        </button>
      </div>
    </section>
  );
}

/** Beside the badge and its Stop button, for as long as a practice is on. */
export function PracticeRunning(props: { messages: Messages; active: boolean; speaking: boolean }) {
  const { messages: t } = props;
  return (
    <section className="card practice">
      <p>{t.practiceAi}</p>
      {props.active && (
        <output className="hint" data-testid="turn">
          {props.speaking ? t.practiceSpeaking : t.practiceYourTurn}
        </output>
      )}
    </section>
  );
}

export function EarSwitch(props: {
  messages: Messages;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  const { messages: t } = props;
  return (
    <div>
      <label className="check">
        <input
          type="checkbox"
          name="say_asked_words"
          checked={props.on}
          onChange={(event) => props.onChange(event.target.checked)}
        />
        {t.earSwitch}
      </label>
      <p className="hint">{t.earHint}</p>
    </div>
  );
}
