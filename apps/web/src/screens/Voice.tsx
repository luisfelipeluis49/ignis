// Voice recognition (D-014, D-055): consent, enrolment, status and deletion. The consent text is
// a DRAFT and says so. A server with the feature off has no such route, and the screen says that.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Api } from "../api.ts";
import { useAction, useLoad } from "../hooks.ts";
import { Failure } from "../parts.tsx";
import { fill, type Text } from "../text.ts";
import {
  type Enrolment,
  type EnrolPhase,
  enrol,
  VOICE_CONSENT_VERSION,
  type VoiceDevices,
} from "../voice.ts";

const CONSENT = [
  "consent_what",
  "consent_use",
  "consent_kept",
  "consent_delete",
  "consent_choice",
] as const;

export function Voice(props: {
  api: Api;
  t: Text;
  token: () => string | null;
  devices: VoiceDevices;
}) {
  const { api, t, devices } = props;
  const { data, error, reload } = useLoad(useCallback(() => api.voiceprint(), [api]));
  const { busy, error: failure, run } = useAction();
  const [agreed, setAgreed] = useState(false);
  const [phase, setPhase] = useState<EnrolPhase | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const current = useRef<Enrolment | null>(null);
  const shown = useRef(true);

  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      current.current?.abandon();
    };
  }, []);

  const start = () =>
    run(async () => {
      setCode(null);
      const created = await api.enrolVoice(VOICE_CONSENT_VERSION);
      const token = props.token();
      if (!token || !shown.current) return;
      current.current = enrol({
        created,
        token,
        version: "0.0.0",
        devices,
        failed: setCode,
        phase: (next) => {
          if (next !== "over") return setPhase(next);
          current.current = null;
          setPhase(null);
          setAgreed(false);
          reload();
        },
      });
    });

  const remove = () =>
    run(async () => {
      await api.deleteVoiceprint();
      await reload();
    });

  if (error === "not_found") return <p className="hint">{t.voiceOff}</p>;
  const day = (at: string | null) => (at ? new Date(at).toLocaleDateString(t.dateLocale) : "");

  return (
    <section className="card">
      <h2>{t.nav_voice}</h2>
      <Failure t={t} code={error} onRetry={reload} />
      <Failure t={t} code={failure ?? code} />
      {!data && !error && <p className="hint">{t.loading}</p>}
      {data?.enrolled && (
        <p data-testid="enrolled">{fill(t.voiceEnrolled, "date", day(data.delete_after))}</p>
      )}
      {data && !data.enrolled && !phase && <p className="hint">{t.voiceNotEnrolled}</p>}

      {data && !phase && (
        <>
          <p role="note" data-testid="draft">
            <strong>{fill(t.consentDraft, "version", VOICE_CONSENT_VERSION)}</strong>
          </p>
          <h3>{t.consentTitle}</h3>
          {CONSENT.map((key) => (
            <p key={key}>{t[key]}</p>
          ))}
          <label className="row">
            <input
              type="checkbox"
              name="agree"
              checked={agreed}
              onChange={(event) => setAgreed(event.target.checked)}
            />
            {t.consentAgree}
          </label>
          <button
            type="button"
            className="primary"
            data-action="enrol"
            disabled={!agreed || busy}
            onClick={start}
          >
            {data.enrolled ? t.voiceAgain : t.voiceRecord}
          </button>
        </>
      )}

      {phase && (
        <div aria-live="polite">
          <p>{t[`voice_${phase === "over" ? "saving" : phase}`]}</p>
          {phase === "recording" && (
            <>
              <p>{t.voicePassage}</p>
              <button
                type="button"
                className="primary"
                data-action="done"
                onClick={() => current.current?.done()}
              >
                {t.voiceDone}
              </button>
            </>
          )}
        </div>
      )}

      {data && (
        <button type="button" data-action="delete-voice" disabled={busy} onClick={remove}>
          {t.voiceDelete}
        </button>
      )}
    </section>
  );
}
