// The company's plan and seats (D-136). No payment is taken in the product: the prices are the
// planned list prices (AGENTS.md 5.2, D-125), and a person is written to.
import { useCallback } from "react";
import type { Api } from "../api.ts";
import { useLoad } from "../hooks.ts";
import { Failure } from "../parts.tsx";
import { fill, type Text } from "../text.ts";

const CONTACT: string = import.meta.env.VITE_CONTACT_EMAIL ?? "";

export function Plan(props: { api: Api; t: Text }) {
  const { api, t } = props;
  const { data, error, reload } = useLoad(useCallback(() => api.plan(), [api]));
  return (
    <>
      <h2>{t.nav_plan}</h2>
      <Failure t={t} code={error} onRetry={reload} />
      {!data && !error && <p className="hint">{t.loading}</p>}
      {data && (
        <section className="card figures" data-testid="plan">
          <p>
            {t[`plan_${data.plan}`]}
            <br />
            {fill(t.planSeats, "n", data.seats_used)}
          </p>
        </section>
      )}
      <div className="tiles">
        {(["pilot", "team", "enterprise"] as const).map((plan) => (
          <section className="card" key={plan}>
            <h3>{t[`plan_${plan}`]}</h3>
            <p className="price">{t[`price_${plan}`]}</p>
            <p className="hint">{t[`terms_${plan}`]}</p>
          </section>
        ))}
      </div>
      <p className="hint">{t.planNote}</p>
      {CONTACT && (
        <p>
          <a href={`mailto:${CONTACT}`}>{t.planTalk}</a>
        </p>
      )}
    </>
  );
}
