// The five-minute spoken practice in the browser (F11). No hints and no judgement while it runs:
// only who is speaking, and what Ignis said, as text.
import { useEffect, useRef, useState } from "react";
import type { Api } from "../api.ts";
import { useAction } from "../hooks.ts";
import { Failure } from "../parts.tsx";
import {
  type PracticeDevices,
  type PracticePhase,
  type Practising,
  practise,
} from "../practice.ts";
import type { Text } from "../text.ts";

export function Practice(props: {
  api: Api;
  t: Text;
  token: () => string | null;
  devices: PracticeDevices;
}) {
  const { api, t, devices } = props;
  const [phase, setPhase] = useState<PracticePhase | null>(null);
  const [line, setLine] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const running = useRef<Practising | null>(null);
  const left = useRef(false);

  // Leaving the screen ends the scene: no microphone stays open behind another view.
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      running.current?.end();
    };
  }, []);

  const start = () => {
    setProblem(null);
    setLine("");
    run(async () => {
      const created = await api.startPractice();
      const token = props.token();
      if (left.current || !token) return;
      running.current = practise({
        created,
        token,
        version: "web",
        devices,
        phase: setPhase,
        said: setLine,
        failed: setProblem,
      });
    });
  };

  const on = phase !== null && phase !== "over";
  return (
    <>
      <h2>{t.practiceTitle}</h2>
      <Failure t={t} code={error ?? problem} />
      {!on && (
        <section className="card">
          {phase === "over" && <output className="hint">{t.practiceEnded}</output>}
          <p>{t.practiceAbout}</p>
          <div className="row">
            <button
              type="button"
              className="primary"
              data-action="practice"
              disabled={busy}
              onClick={start}
            >
              {phase === "over" ? t.practiceAgain : t.practiceStart}
            </button>
          </div>
        </section>
      )}
      {on && (
        <section className="card feature" data-testid="scene">
          <p className="caption">{t.practiceAi}</p>
          {line && <p className="scene-line">{line}</p>}
          <output data-testid="turn">
            {phase === "speaking"
              ? t.practiceSpeaking
              : phase === "listening"
                ? t.practiceYourTurn
                : t.loading}
          </output>
          <div className="row">
            {phase === "speaking" && (
              <button
                type="button"
                data-action="interrupt"
                onClick={() => running.current?.interrupt()}
              >
                {t.practiceInterrupt}
              </button>
            )}
            <button type="button" data-action="end" onClick={() => running.current?.end()}>
              {t.practiceEnd}
            </button>
          </div>
        </section>
      )}
    </>
  );
}
