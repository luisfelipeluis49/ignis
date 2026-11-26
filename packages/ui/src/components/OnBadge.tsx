import type { CaptureState } from "../bridge.ts";
import type { Messages } from "../i18n/index.ts";

/** Shown for as long as the shell reports any phase but idle, with Stop beside it (F1, 8.3). */
export function OnBadge(props: {
  messages: Messages;
  capture: CaptureState;
  stopping: boolean;
  onStop: () => void;
}) {
  const { messages: t, capture } = props;
  if (capture.phase === "idle") return null;
  const detail =
    capture.phase === "starting"
      ? t.phaseStarting
      : capture.phase === "stopping"
        ? t.phaseStopping
        : capture.practice
          ? t.listeningPractice
          : capture.sources.includes("system")
            ? t.listeningBoth
            : t.listeningMic;

  return (
    <div className="on">
      <div className="row">
        <output className="badge" data-testid="badge">
          <span className="dot" aria-hidden="true" />
          {t.badge}
        </output>
        <button type="button" data-action="stop" disabled={props.stopping} onClick={props.onStop}>
          {t.stop}
        </button>
      </div>
      <p className="hint">{detail}</p>
      {capture.warnings.map((warning) => (
        <p key={warning} className="warning">
          {t[`warning_${warning}`]}
        </p>
      ))}
    </div>
  );
}
