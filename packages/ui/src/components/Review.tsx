// My words (F10), the private reports (F9) and the weekly digest (F12). Words and states only:
// nothing here grades the person (product rules 7 and 8).
import type { LearningState, Report, ReportWordNeeded } from "@ignis/contracts";
import type { ReactNode } from "react";
import { errorText, type Messages, type UiLanguage } from "../i18n/index.ts";
import type { Resource, ReviewState } from "../use-review.ts";

export type View = "home" | "practice" | "words" | "reports" | "digest" | "profile";

const STATES: LearningState[] = ["DISCOVERED", "ASSISTED", "REINFORCED", "USED_INDEPENDENTLY"];

const fill = (text: string, name: string, value: string | number) =>
  text.replace(`{${name}}`, () => String(value));

const dateText = (language: UiLanguage, at: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(at),
  );

export function Views(props: { messages: Messages; view: View; onView: (view: View) => void }) {
  const { messages: t } = props;
  const views: [View, string][] = [
    ["home", t.viewHome],
    ["practice", t.viewPractice],
    ["words", t.viewWords],
    ["reports", t.viewReports],
    ["digest", t.viewDigest],
    ["profile", t.viewProfile],
  ];
  return (
    <nav className="views" aria-label={t.views}>
      {views.map(([view, label]) => (
        <button
          key={view}
          type="button"
          data-view={view}
          aria-current={props.view === view ? "page" : undefined}
          onClick={() => props.onView(view)}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}

/** Loading, error and refresh around what a fetch gave; what an earlier one gave stays. */
function Loaded<T>(props: {
  messages: Messages;
  resource: Resource<T>;
  onRefresh: () => void;
  children: (data: T) => ReactNode;
}) {
  const { messages: t, resource } = props;
  const { data, loading, error } = resource;
  return (
    <>
      <div className="row between">
        <p className="hint">{t.private}</p>
        <button type="button" data-action="refresh" disabled={loading} onClick={props.onRefresh}>
          {error ? t.retry : t.refresh}
        </button>
      </div>
      {error && (
        <p className="warning" role="alert">
          {error.code === "not_found" ? t.reviewNotFound : errorText(t, error)}
        </p>
      )}
      {loading && data === null && <output className="hint">{t.loading}</output>}
      {data !== null && props.children(data)}
    </>
  );
}

function More(props: { messages: Messages; show: boolean; busy: boolean; onMore: () => void }) {
  if (!props.show) return null;
  return (
    <button type="button" data-action="more" disabled={props.busy} onClick={props.onMore}>
      {props.messages.loadMore}
    </button>
  );
}

function WordsNeeded(props: { messages: Messages; words: ReportWordNeeded[] }) {
  if (props.words.length === 0) return null;
  return (
    <section>
      <h3>{props.messages.reportWords}</h3>
      <ul>
        {props.words.map((word) => (
          <li key={word.expression}>
            <strong>{word.expression}</strong> <span>{word.meaning}</span>{" "}
            <span className="hint">{fill(props.messages.timesNeeded, "n", word.times)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Words(props: { messages: Messages; review: ReviewState }) {
  const { messages: t, review } = props;
  return (
    <>
      <h2>{t.viewWords}</h2>
      <label>
        {t.stateFilter}
        <select
          name="state"
          value={review.filter ?? ""}
          onChange={(event) =>
            review.filterBy(STATES.find((state) => state === event.target.value) ?? null)
          }
        >
          <option value="">{t.stateAll}</option>
          {STATES.map((state) => (
            <option key={state} value={state}>
              {t[`state_${state}`]}
            </option>
          ))}
        </select>
      </label>
      <Loaded messages={t} resource={review.words} onRefresh={review.refreshWords}>
        {(page) => (
          <>
            {page.items.length === 0 && (
              <p className="hint">{review.filter ? t.wordsEmptyFiltered : t.wordsEmpty}</p>
            )}
            {page.items.map((word) => (
              <article key={word.learning_event_id} className="card" data-testid="word">
                <p className="expression" lang={word.language}>
                  {word.expression}
                </p>
                <p>{word.meaning}</p>
                <p className="hint">
                  {t[`state_${word.learning_state}`]} · {fill(t.timesNeeded, "n", word.moments)}
                </p>
              </article>
            ))}
            <More
              messages={t}
              show={page.next_cursor !== null}
              busy={review.words.loading}
              onMore={review.moreWords}
            />
          </>
        )}
      </Loaded>
    </>
  );
}

function ReportView(props: { messages: Messages; language: UiLanguage; report: Report }) {
  const { messages: t, report } = props;
  const { body } = report;
  return (
    <article className="report">
      <h2>{fill(t.reportTitle, "date", dateText(props.language, report.created_at))}</h2>
      {body.mistakes.length === 0 && body.my_sentences.length === 0 && (
        <p className="hint">{t.reportNoMistakes}</p>
      )}
      {body.mistakes.length > 0 && (
        <section>
          <h3>{t.reportMistakes}</h3>
          {body.mistakes.some((mistake) => !mistake.said) && (
            <p className="hint">{t.reportNoQuotes}</p>
          )}
          {body.mistakes.map((mistake) => (
            <div key={`${mistake.kind}:${mistake.topic}:${mistake.said}`} className="card">
              <p className="hint">
                {t[`kind_${mistake.kind}`]} · {t[`topic_${mistake.topic}`]}
                {mistake.count > 1 && ` · ${fill(t.reportTimes, "n", mistake.count)}`}
              </p>
              {mistake.said && (
                <p>
                  <span className="hint">{t.reportSaid}:</span> {mistake.said}
                </p>
              )}
              {mistake.better && (
                <p>
                  <span className="hint">{t.reportBetter}:</span> <strong>{mistake.better}</strong>
                </p>
              )}
              {/* In the person's own language, whatever the panel is set to. */}
              {mistake.why && <p>{mistake.why}</p>}
            </div>
          ))}
        </section>
      )}
      {body.my_sentences.length > 0 && (
        <section>
          <h3>{t.reportSentences}</h3>
          <ul>
            {body.my_sentences.map((sentence) => (
              <li key={sentence.segment_id}>
                <p className="hint">{sentence.text}</p>
                <p>{sentence.better}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <WordsNeeded messages={t} words={body.words_needed} />
      {body.went_well.length > 0 && (
        <section>
          <h3>{t.reportWentWell}</h3>
          <ul>
            {body.went_well.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      )}
      {body.focus_next && (
        <section>
          <h3>{t.reportFocus}</h3>
          <p>{body.focus_next}</p>
        </section>
      )}
    </article>
  );
}

function Reports(props: { messages: Messages; language: UiLanguage; review: ReviewState }) {
  const { messages: t, language, review } = props;
  if (review.openId !== null) {
    return (
      <>
        <button type="button" data-action="back" onClick={review.closeReport}>
          {t.back}
        </button>
        <Loaded messages={t} resource={review.report} onRefresh={review.reloadReport}>
          {(report) => <ReportView messages={t} language={language} report={report} />}
        </Loaded>
      </>
    );
  }
  return (
    <>
      <h2>{t.viewReports}</h2>
      <Loaded messages={t} resource={review.reports} onRefresh={review.refreshReports}>
        {(page) => (
          <>
            {page.items.length === 0 && <p className="hint">{t.reportsEmpty}</p>}
            {page.items.map((item) => (
              <button
                key={item.report_id}
                type="button"
                data-report={item.report_id}
                onClick={() => review.openReport(item.report_id)}
              >
                {fill(t.reportTitle, "date", dateText(language, item.created_at))}
              </button>
            ))}
            <More
              messages={t}
              show={page.next_cursor !== null}
              busy={review.reports.loading}
              onMore={review.moreReports}
            />
          </>
        )}
      </Loaded>
    </>
  );
}

function WeeklyDigest(props: { messages: Messages; review: ReviewState }) {
  const { messages: t, review } = props;
  return (
    <>
      <h2>{t.viewDigest}</h2>
      <Loaded messages={t} resource={review.digest} onRefresh={review.refreshDigest}>
        {(digest) => {
          const empty =
            digest.meetings === 0 && digest.words_needed.length === 0 && digest.moved.length === 0;
          return (
            <>
              <h3>{fill(t.digestTitle, "week", digest.week)}</h3>
              <p className={empty ? "hint" : undefined}>
                {empty ? t.digestEmpty : fill(t.digestMeetings, "n", digest.meetings)}
              </p>
              <WordsNeeded messages={t} words={digest.words_needed} />
              {digest.moved.length > 0 && (
                <section>
                  <h3>{t.digestMoved}</h3>
                  <ul>
                    {digest.moved.map((move) => (
                      <li key={`${move.language}:${move.expression}`}>
                        <strong lang={move.language}>{move.expression}</strong>{" "}
                        <span>
                          {move.from ? t[`state_${move.from}`] : t.stateNew} →{" "}
                          {t[`state_${move.to}`]}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {!empty && <p>{digest.encouragement}</p>}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

export function ReviewView(props: {
  messages: Messages;
  language: UiLanguage;
  view: View;
  review: ReviewState;
}) {
  const { messages, language, view, review } = props;
  return (
    <section className="review">
      {view === "words" && <Words messages={messages} review={review} />}
      {view === "reports" && <Reports messages={messages} language={language} review={review} />}
      {view === "digest" && <WeeklyDigest messages={messages} review={review} />}
    </section>
  );
}
