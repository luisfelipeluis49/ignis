// The audit log for admins (F16, D-075): what admins, operators and the directory did.
import { AUDIT_ACTIONS, type AuditAction, type AuditEvent } from "@ignis/contracts";
import { type FormEvent, useCallback, useState } from "react";
import type { Api, AuditFilter } from "../api.ts";
import { useAction, useLoad } from "../hooks.ts";
import { Failure, Field, Select } from "../parts.tsx";
import type { Text } from "../text.ts";

/** A day chosen in this browser, from its first or to its last moment. */
const moment = (day: string, time: string) =>
  day ? new Date(`${day}T${time}`).toISOString() : undefined;

function Row(props: { t: Text; event: AuditEvent }) {
  const { t, event } = props;
  const { actor, target } = event;
  return (
    <li className="card" data-testid="audit">
      <strong>{t[`audit_${event.action}`]}</strong>
      <span className="hint">
        {new Date(event.at).toLocaleString(t.dateLocale)} ·{" "}
        {actor.display_name ?? t[`actor_${actor.kind}`]}
      </span>
      <span className="hint">
        {target.type} {target.id}
      </span>
      {Object.entries(event.details).map(([name, value]) => (
        <span key={name} className="hint">
          {name}: {value}
        </span>
      ))}
    </li>
  );
}

/** Hands the browser a file it already holds. */
function save(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Not at once: some browsers read it after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Audit(props: { api: Api; t: Text }) {
  const { api, t } = props;
  const [action, setAction] = useState<AuditAction | "">("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [filter, setFilter] = useState<AuditFilter>({});
  const { data, setData, error, reload } = useLoad(
    useCallback(() => api.audit(filter, null), [api, filter]),
  );
  const more = useAction();
  const download = useAction();

  const chosen = (): AuditFilter => {
    const start = moment(from, "00:00:00.000");
    const end = moment(to, "23:59:59.999");
    return {
      ...(action ? { action } : {}),
      ...(start ? { from: start } : {}),
      ...(end ? { to: end } : {}),
    };
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setFilter(chosen());
  };

  const next = (cursor: string) =>
    more.run(async () => {
      const page = await api.audit(filter, cursor);
      setData((old) => old && { ...page, items: [...old.items, ...page.items] });
    });

  return (
    <>
      <form className="card" data-form="audit" onSubmit={submit}>
        <h2>{t.nav_audit}</h2>
        <p className="hint">{t.auditAbout}</p>
        <Select
          label={t.auditAction}
          name="action"
          value={action}
          options={[
            ["", t.filterAll] as const,
            ...AUDIT_ACTIONS.map((name) => [name, t[`audit_${name}`]] as const),
          ]}
          onChange={setAction}
        />
        <Field label={t.from} name="from" type="date" value={from} onChange={setFrom} />
        <Field label={t.to} name="to" type="date" value={to} onChange={setTo} />
        <button type="submit" className="primary">
          {t.show}
        </button>
        <button
          type="button"
          data-action="csv"
          disabled={download.busy}
          onClick={() => download.run(async () => save(await api.auditCsv(chosen()), "audit.csv"))}
        >
          {t.auditCsv}
        </button>
        <p className="hint">{t.auditCsvAbout}</p>
        <Failure t={t} code={download.error} />
      </form>
      <Failure t={t} code={error} onRetry={reload} />
      <Failure t={t} code={more.error} />
      {!data && !error && <p className="hint">{t.loading}</p>}
      {data?.items.length === 0 && <p className="hint">{t.auditNothing}</p>}
      <ul className="rows">
        {data?.items.map((event) => (
          <Row key={event.audit_event_id} t={t} event={event} />
        ))}
      </ul>
      {data?.next_cursor && (
        <button
          type="button"
          data-action="more"
          disabled={more.busy}
          onClick={() => next(data.next_cursor as string)}
        >
          {t.loadMore}
        </button>
      )}
    </>
  );
}
