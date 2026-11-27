// Company settings (admins, D-037). The whole object is sent.
import type { CompanySettings } from "@ignis/contracts";
import { type FormEvent, useCallback, useState } from "react";
import type { Api } from "../api.ts";
import { useAction, useLoad } from "../hooks.ts";
import { Failure, Field } from "../parts.tsx";
import type { Text } from "../text.ts";

type Flag = "reports_enabled" | "notice_required" | "listener_help_enabled";

const whole = (value: string, min: number, max: number) =>
  value.trim() !== "" && Number.isInteger(Number(value)) && +value >= min && +value <= max;

function Form(props: { api: Api; t: Text; initial: CompanySettings }) {
  const { api, t, initial } = props;
  const [flags, setFlags] = useState(initial);
  const [days, setDays] = useState(String(initial.retention_days));
  const [cap, setCap] = useState(String(initial.listener_help_hours_cap ?? ""));
  const [reports, setReports] = useState(String(initial.report_retention_months));
  const [audit, setAudit] = useState(String(initial.audit_retention_months));
  const [bad, setBad] = useState(false);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const retention_days = Number(days);
    const listener_help_hours_cap = cap.trim() === "" ? null : Number(cap);
    const report_retention_months = Number(reports);
    const audit_retention_months = Number(audit);
    const wrong =
      !whole(days, 0, 90) ||
      !whole(reports, 0, 12) ||
      !whole(audit, 12, 84) ||
      (listener_help_hours_cap !== null &&
        !(Number.isFinite(listener_help_hours_cap) && listener_help_hours_cap >= 0));
    setBad(wrong);
    setSaved(false);
    if (wrong) return;
    run(async () => {
      await api.saveSettings({
        ...flags,
        retention_days,
        listener_help_hours_cap,
        report_retention_months,
        audit_retention_months,
      });
      setSaved(true);
    });
  };

  const check = (name: Flag, label: string) => (
    <label className="check">
      <input
        type="checkbox"
        name={name}
        checked={flags[name]}
        onChange={(event) => setFlags({ ...flags, [name]: event.target.checked })}
      />
      {label}
    </label>
  );

  return (
    <form className="card" data-form="settings" onSubmit={submit} noValidate>
      <h2>{t.nav_settings}</h2>
      {check("reports_enabled", t.reportsEnabled)}
      {check("notice_required", t.noticeRequired)}
      <Field label={t.retentionDays} name="retention_days" value={days} onChange={setDays} />
      <Field
        label={t.reportMonths}
        name="report_retention_months"
        value={reports}
        onChange={setReports}
      />
      <Field
        label={t.auditMonths}
        name="audit_retention_months"
        value={audit}
        onChange={setAudit}
      />
      <p className="hint">{t.retentionMonthsAbout}</p>
      {check("listener_help_enabled", t.listenerHelp)}
      <Field label={t.listenerCap} name="listener_help_hours_cap" value={cap} onChange={setCap} />
      {bad && <p role="alert">{t.badNumber}</p>}
      <Failure t={t} code={error} />
      <button type="submit" className="primary" disabled={busy}>
        {t.save}
      </button>
      <output className="hint">{saved ? t.saved : ""}</output>
    </form>
  );
}

export function Settings(props: { api: Api; t: Text }) {
  const { api, t } = props;
  const { data, error, reload } = useLoad(useCallback(() => api.settings(), [api]));
  return (
    <>
      <Failure t={t} code={error} onRetry={reload} />
      {!data && !error && <p className="hint">{t.loading}</p>}
      {data && <Form api={api} t={t} initial={data} />}
    </>
  );
}
