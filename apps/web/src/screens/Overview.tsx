// The person's own week at a glance (F12): counts of their own words and meetings, practice, and
// their latest reports by date. No scores (product rule 7).
import { useCallback } from "react";
import type { Api } from "../api.ts";
import { useLoad } from "../hooks.ts";
import { Failure } from "../parts.tsx";
import { fill, type Text } from "../text.ts";

const RECENT = 3;

export function Overview(props: {
  api: Api;
  t: Text;
  onPractice: () => void;
  onReports: () => void;
}) {
  const { api, t } = props;
  const week = useLoad(useCallback(() => api.digest(), [api]));
  const reports = useLoad(useCallback(() => api.reports(), [api]));
  const digest = week.data;
  const when = new Intl.DateTimeFormat(t.dateLocale, { dateStyle: "medium", timeStyle: "short" });
  const tiles: [string, number][] = digest
    ? [
        [t.tileMeetings, digest.meetings],
        [t.tileNeeded, digest.words_needed.length],
        [t.tileMoved, digest.moved.length],
        [t.tileOwn, digest.moved.filter((m) => m.to === "USED_INDEPENDENTLY").length],
      ]
    : [];

  return (
    <>
      <h2>{t.nav_overview}</h2>
      <p className="hint">{t.private}</p>
      <Failure t={t} code={week.error} onRetry={week.reload} />
      {!digest && !week.error && <p className="hint">{t.loading}</p>}
      {digest && (
        <div className="tiles" data-testid="tiles">
          {tiles.map(([label, value], i) => (
            <section className={i === 0 ? "card feature stat" : "card stat"} key={label}>
              <p className="price">{value}</p>
              <p className="hint">{label}</p>
            </section>
          ))}
        </div>
      )}
      <section className="card feature">
        <h3>{t.practiceTitle}</h3>
        <p>{t.practiceAbout}</p>
        <div className="row">
          <button
            type="button"
            className="primary"
            data-action="go-practice"
            onClick={props.onPractice}
          >
            {t.practiceStart}
          </button>
        </div>
      </section>
      {digest && digest.words_needed.length > 0 && (
        <section className="card">
          <h3>{t.reportWords}</h3>
          <ul>
            {digest.words_needed.map((word) => (
              <li key={word.expression}>
                <strong>{word.expression}</strong> <span>{word.meaning}</span>
              </li>
            ))}
          </ul>
          <p>{digest.encouragement}</p>
        </section>
      )}
      <section className="card" data-testid="recent">
        <h3>{t.nav_reports}</h3>
        <Failure t={t} code={reports.error} onRetry={reports.reload} />
        {reports.data?.items.length === 0 && <p className="hint">{t.reportsEmpty}</p>}
        <ul className="rows">
          {reports.data?.items.slice(0, RECENT).map((report) => (
            <li key={report.report_id}>
              {fill(t.reportTitle, "date", when.format(new Date(report.created_at)))}
            </li>
          ))}
        </ul>
        <div className="row">
          <button type="button" data-action="go-reports" onClick={props.onReports}>
            {t.open}
          </button>
        </div>
      </section>
    </>
  );
}
