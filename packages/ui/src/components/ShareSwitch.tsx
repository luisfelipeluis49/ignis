// "I'm sharing my screen" (D-135): the system cannot be relied on to keep a card out of a screen
// share, so the person says when one is on, and no card is drawn.
import type { Messages } from "../i18n/index.ts";

export function ShareSwitch(props: {
  messages: Messages;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  const { messages: t, on } = props;
  return (
    <div>
      <label className="check">
        <input
          type="checkbox"
          name="screen_sharing"
          checked={on}
          onChange={(event) => props.onChange(event.target.checked)}
        />
        {t.shareSwitch}
      </label>
      {on && <output className="warning">{t.shareHint}</output>}
    </div>
  );
}
