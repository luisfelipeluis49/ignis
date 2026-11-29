// The shared transcript on the web (D-016, D-069 to D-072): one's consent, one's meetings and a
// meeting's lines with meanings on hover, focus or touch. It shows no hint, word card or practice.
// What it holds is what people said: kept on screen only, never stored or logged.
import type {
  Language,
  MeetingSummary,
  SharedLine,
  SharedSpan,
  SharedTranscript,
  SharedTranscriptConsent,
} from "@ignis/contracts";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { type Api, ApiError } from "../api.ts";
import { useAction, useLoad } from "../hooks.ts";
import { Failure, Select } from "../parts.tsx";
import { fill, type Text } from "../text.ts";

/** The consent text this app shows (share_* in i18n). A DRAFT until legal review. */
export const TRANSCRIPT_CONSENT_VERSION = "2026-11-26-draft";

const CONSENT = [
  "share_what",
  "share_who",
  "share_others",
  "share_kept",
  "share_withdraw",
  "share_choice",
] as const;

/** What the server holds about the person's choice (D-083). */
function consentState(t: Text, now: SharedTranscriptConsent): string {
  if (!now.at) return t.shareNever;
  const date = new Date(now.at).toLocaleString(t.dateLocale);
  if (!now.granted) return fill(t.shareOff, "date", date);
  // Nothing more is shared under a consent to an earlier wording.
  const line = now.text_version === now.current_text_version ? t.shareOn : t.shareEarlier;
  return fill(fill(line, "date", date), "version", now.text_version ?? "");
}

function Consent(props: { api: Api; t: Text; onChanged: () => void; onReload: () => void }) {
  const { api, t } = props;
  const [agreed, setAgreed] = useState(false);
  const [asking, setAsking] = useState(false);
  /** The server refused the wording of this page. */
  const [refused, setRefused] = useState(false);
  const read = useLoad(useCallback(() => api.transcriptConsent(), [api]));
  const { data: now, setData: setNow } = read;
  const { busy, error, run } = useAction();

  // This page shows another wording than the one in force: only a newer page can be agreed to.
  const outdated = now !== null && now.current_text_version !== TRANSCRIPT_CONSENT_VERSION;
  const sharing = !!now?.granted && now.text_version === now.current_text_version;

  const set = (granted: boolean) =>
    run(async () => {
      try {
        setNow(await api.shareTranscript(granted, TRANSCRIPT_CONSENT_VERSION));
      } catch (failure) {
        if (!(failure instanceof ApiError) || failure.code !== "stale_consent_text") throw failure;
        // Nothing was recorded: read again, and ask again.
        setAgreed(false);
        setRefused(true);
        await read.reload();
        return;
      }
      setRefused(false);
      setAgreed(false);
      setAsking(false);
      props.onChanged();
    });

  return (
    <section className="card">
      <h2>{t.shareTitle}</h2>
      <p role="note" data-testid="draft">
        <strong>{fill(t.consentDraft, "version", TRANSCRIPT_CONSENT_VERSION)}</strong>
      </p>
      {CONSENT.map((line) => (
        <p key={line}>{t[line]}</p>
      ))}
      <Failure t={t} code={read.error} onRetry={read.reload} />
      {!now && !read.error && <p className="hint">{t.loading}</p>}
      {now && <output>{consentState(t, now)}</output>}
      {(outdated || refused) && (
        <div role="alert">
          <p>{outdated ? t.shareOutdated : t.shareChanged}</p>
          {outdated && (
            <button type="button" data-action="reload-page" onClick={props.onReload}>
              {t.shareReload}
            </button>
          )}
        </div>
      )}
      {!sharing && (
        <>
          <label className="check">
            <input
              type="checkbox"
              name="share_agree"
              checked={agreed}
              disabled={outdated}
              onChange={(event) => setAgreed(event.target.checked)}
            />
            {t.shareAgree}
          </label>
          <button
            type="button"
            className="primary"
            data-action="share"
            disabled={!agreed || outdated || busy}
            onClick={() => set(true)}
          >
            {t.shareStart}
          </button>
        </>
      )}
      {/* Offered unless the server says there is nothing to stop: never lost to a failed read. */}
      {now?.granted === false ? null : asking ? (
        <div className="row">
          <span>{t.shareStopConfirm}</span>
          <button
            type="button"
            data-action="unshare-yes"
            disabled={busy}
            onClick={() => set(false)}
          >
            {t.shareStopYes}
          </button>
          <button type="button" onClick={() => setAsking(false)}>
            {t.cancel}
          </button>
        </div>
      ) : (
        <button type="button" data-action="unshare" onClick={() => setAsking(true)}>
          {t.shareStop}
        </button>
      )}
      <Failure t={t} code={error} />
    </section>
  );
}

/** A word or expression with its meaning: on hover and focus by style, on touch by a click. */
function Gloss(props: { t: Text; span: SharedSpan; word: string }) {
  const { t, span, word } = props;
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className={open ? "gloss open" : "gloss"}>
      <button
        type="button"
        data-span={span.kind}
        aria-describedby={id}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          setOpen(false);
          event.currentTarget.blur();
        }}
      >
        {word}
      </button>
      <span role="tooltip" id={id} className="tip">
        <span className="hint">{t[`span_${span.kind}`]}</span>{" "}
        <span lang={span.meaning_language}>{span.meaning}</span>
      </span>
    </span>
  );
}

/** `start` and `end` index the text as a JavaScript string; a span that does not fit is left out. */
export function pieces(
  text: string,
  spans: readonly SharedSpan[],
): { from: number; text: string; span: SharedSpan | null }[] {
  const found: { from: number; text: string; span: SharedSpan | null }[] = [];
  let at = 0;
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    if (span.start < at || span.end <= span.start || span.end > text.length) continue;
    if (span.start > at) found.push({ from: at, text: text.slice(at, span.start), span: null });
    found.push({ from: span.start, text: text.slice(span.start, span.end), span });
    at = span.end;
  }
  if (at < text.length) found.push({ from: at, text: text.slice(at), span: null });
  return found;
}

function Line(props: { t: Text; line: SharedLine; target: Target }) {
  const { t, line, target } = props;
  const time = new Date(line.at).toLocaleTimeString(t.dateLocale);
  // Somebody not sharing: no name and no words, in the reader's language.
  if (!line.speaker.user_id) {
    return (
      <li className="line hint" data-testid="shared-line">
        {time} · {t.notSharing}
      </li>
    );
  }
  return (
    <li className="line" data-testid="shared-line">
      <span className="hint">{time}</span> <span className="speaker">{line.speaker.label}</span>
      <p lang={line.language}>
        {pieces(line.text, line.spans).map((piece) =>
          piece.span ? (
            <Gloss key={piece.from} t={t} span={piece.span} word={piece.text} />
          ) : (
            <span key={piece.from}>{piece.text}</span>
          ),
        )}
      </p>
      {line.translation !== null && target !== "none" && (
        <p className="translation" lang={target}>
          {line.translation}
        </p>
      )}
    </li>
  );
}

type Target = "none" | Language;

function Meeting(props: { api: Api; t: Text; id: string; onBack: () => void }) {
  const { api, t, id } = props;
  const [target, setTarget] = useState<Target>("none");
  const [data, setData] = useState<SharedTranscript | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  const read = useCallback(
    async (into: Target) => {
      latest.current += 1;
      const mine = latest.current;
      setError(null);
      setBusy(true);
      try {
        const next = await api.transcript(id, into === "none" ? null : (into as Language));
        if (mine === latest.current) setData(next);
      } catch (failure) {
        if (mine !== latest.current) return;
        const code = failure instanceof ApiError ? failure.code : "internal";
        // Taken back or expired: what was on screen goes too.
        if (code === "not_found") setData(null);
        // The lines stay; another language's translations do not.
        else {
          setData(
            (old) => old && { ...old, lines: old.lines.map((l) => ({ ...l, translation: null })) },
          );
        }
        setError(code);
      }
      if (mine === latest.current) setBusy(false);
    },
    [api, id],
  );

  useEffect(() => {
    read(target);
  }, [read, target]);

  // The server translates a limited number of lines at a time.
  const untranslated =
    target !== "none" &&
    data?.lines.some((l) => l.speaker.user_id && l.language !== target && l.translation === null);

  return (
    <section className="card">
      <button type="button" data-action="back" onClick={props.onBack}>
        {t.backToMeetings}
      </button>
      <Select
        label={t.translation}
        name="translate"
        value={target}
        options={[
          ["none", t.translationNone],
          ["en", t.lang_en],
          ["pt-BR", t["lang_pt-BR"]],
          ["es-419", t["lang_es-419"]],
        ]}
        onChange={setTarget}
      />
      <p className="hint">{t.spansAbout}</p>
      <Failure
        t={t}
        code={error === "not_found" ? "transcript_gone" : error}
        onRetry={() => read(target)}
      />
      {busy && <p className="hint">{t.loading}</p>}
      {data && (
        <>
          <p className="hint">
            {fill(t.keptUntil, "date", new Date(data.expires_at).toLocaleDateString(t.dateLocale))}
          </p>
          <ul className="transcript">
            {data.lines.map((line) => (
              <Line key={line.segment_id} t={t} line={line} target={target} />
            ))}
          </ul>
        </>
      )}
      {untranslated && !busy && !error && (
        <button type="button" data-action="translate-more" onClick={() => read(target)}>
          {t.translateMore}
        </button>
      )}
    </section>
  );
}

export function Transcripts(props: { api: Api; t: Text; onReload: () => void }) {
  const { api, t } = props;
  const { data, setData, error, reload } = useLoad(useCallback(() => api.meetings(null), [api]));
  const action = useAction();
  const [open, setOpen] = useState<string | null>(null);

  if (open) return <Meeting api={api} t={t} id={open} onBack={() => setOpen(null)} />;

  const more = (cursor: string) =>
    action.run(async () => {
      const next = await api.meetings(cursor);
      setData((page) => page && { ...next, items: [...page.items, ...next.items] });
    });

  const label = (meeting: MeetingSummary) =>
    meeting.title ??
    `${new Date(meeting.started_at).toLocaleString(t.dateLocale)} – ${new Date(
      meeting.ended_at,
    ).toLocaleTimeString(t.dateLocale)}`;

  return (
    <>
      <Consent api={api} t={t} onChanged={reload} onReload={props.onReload} />
      <h2>{t.meetingsTitle}</h2>
      <Failure t={t} code={error} onRetry={reload} />
      <Failure t={t} code={action.error} />
      {!data && !error && <p className="hint">{t.loading}</p>}
      {data?.items.length === 0 && <p className="hint">{t.noMeetings}</p>}
      <ul className="rows">
        {data?.items.map((meeting) => (
          <li key={meeting.meeting_id} className="card" data-testid="meeting">
            <strong>{label(meeting)}</strong>
            <span className="hint">
              {meeting.participants.map((person) => person.display_name).join(", ")}
            </span>
            <button type="button" data-action="open" onClick={() => setOpen(meeting.meeting_id)}>
              {t.openTranscript}
            </button>
          </li>
        ))}
      </ul>
      {data?.next_cursor && (
        <button
          type="button"
          data-action="more"
          disabled={action.busy}
          onClick={() => more(data.next_cursor as string)}
        >
          {t.loadMore}
        </button>
      )}
    </>
  );
}
