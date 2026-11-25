import type { TranscriptLinePayload } from "@ignis/contracts";
import { useEffect, useRef, useState } from "react";
import type { Messages } from "../i18n/index.ts";

/** The person's private working view. Off until asked for (F2); the choice is not remembered. */
export function Transcript(props: { messages: Messages; lines: TranscriptLinePayload[] }) {
  const { messages: t, lines } = props;
  const [shown, setShown] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const last = lines.at(-1);

  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the newest sentence
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [last, shown]);

  return (
    <section className="card">
      <button
        type="button"
        data-action="transcript"
        aria-expanded={shown}
        onClick={() => setShown(!shown)}
      >
        {shown ? t.hideTranscript : t.showTranscript}
      </button>
      {shown && (
        <>
          <h2>{t.transcriptTitle}</h2>
          <p className="hint">{t.transcriptPrivate}</p>
          {lines.length === 0 && <p className="hint">{t.transcriptEmpty}</p>}
          <ol className="lines" ref={list}>
            {lines.map((line) => (
              <li key={line.segment_id} className={line.final ? "line" : "line partial"}>
                <span className="speaker">
                  {line.speaker.user_id === null ? line.speaker.label : t.you}
                </span>
                <span lang={line.language}>{line.text}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
