// The team view (F14, D-074, D-079): the company's counts, never a person. It asks for the
// aggregates only; no member list or name is read or shown here.
import type { CompanyInsights } from "@ignis/contracts";
import { LEARNING_STATES } from "@ignis/contracts";
import { useCallback, useState } from "react";
import type { Api } from "../api.ts";
import { useLoad } from "../hooks.ts";
import { Failure, Select } from "../parts.tsx";
import { fill, type Text } from "../text.ts";

const PERIODS = ["7", "30", "90"] as const;

function Table(props: {
  t: Text;
  name: string;
  title: string;
  head: string[];
  rows: (string | number)[][];
}) {
  const { t, name, title, head, rows } = props;
  return (
    <section className="card" data-table={name}>
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="hint">{t.insightsNothing}</p>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {head.map((column) => (
                  <th key={column} scope="col">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.join("|")}>
                  {row.map((cell, i) => (
                    <td key={head[i]}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Figures(props: { t: Text; data: CompanyInsights }) {
  const { t, data } = props;
  const day = (at: string) => new Date(at).toLocaleDateString(t.dateLocale, { timeZone: "UTC" });
  const period = (
    <p className="hint">
      {fill(fill(t.insightsPeriod, "from", day(data.from)), "to", day(data.to))}
    </p>
  );
  if (data.suppressed) {
    return (
      <>
        {period}
        <p role="status" data-testid="suppressed">
          {t.insightsSuppressed}
        </p>
      </>
    );
  }
  const states = data.learning_states;
  return (
    <>
      {period}
      <section className="card figures">
        <p>
          {fill(t.activeSeats, "n", data.active_seats)}
          <br />
          {fill(t.meetingsCount, "n", data.meetings)}
        </p>
      </section>
      <Table
        t={t}
        name="expressions"
        title={t.neededExpressions}
        head={[t.expression, t.meaning, t.people, t.times]}
        rows={data.needed_expressions.map((e) => [e.expression, e.meaning, e.people, e.times])}
      />
      <Table
        t={t}
        name="mistakes"
        title={t.sharedMistakes}
        head={[t.kind, t.topic, t.people, t.times]}
        rows={data.mistakes.map((m) => [
          t[`kind_${m.kind}`],
          t[`topic_${m.topic}`],
          m.people,
          m.times,
        ])}
      />
      <Table
        t={t}
        name="terms"
        title={t.explainedTerms}
        head={[t.surface, t.people, t.times]}
        rows={data.terms_explained.map((e) => [e.expression, e.people, e.times])}
      />
      <section className="card" data-table="states">
        <h3>{t.learningStates}</h3>
        {states ? (
          <ul className="rows">
            {LEARNING_STATES.map((state) => (
              <li key={state}>
                {t[`state_${state}`]}: {states[state]}
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">{t.insightsNothing}</p>
        )}
      </section>
      <Table
        t={t}
        name="weekly"
        title={t.weeklyTrend}
        head={[t.week, t.meetingsColumn, t.seatsColumn]}
        rows={data.weekly.map((w) => [w.week, w.meetings, w.active_seats])}
      />
    </>
  );
}

export function Insights(props: { api: Api; t: Text }) {
  const { api, t } = props;
  const [days, setDays] = useState<(typeof PERIODS)[number]>("30");
  const { data, error, reload } = useLoad(
    useCallback(() => api.insights(Number(days)), [api, days]),
  );
  return (
    <>
      <h2>{t.nav_insights}</h2>
      <p className="hint">{t.insightsAbout}</p>
      <Select
        label={t.period}
        name="days"
        value={days}
        options={PERIODS.map((value) => [value, fill(t.lastDays, "n", value)] as const)}
        onChange={setDays}
      />
      <Failure t={t} code={error} onRetry={reload} />
      {!data && !error && <p className="hint">{t.loading}</p>}
      {data && <Figures t={t} data={data} />}
    </>
  );
}
