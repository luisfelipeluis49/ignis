// The company glossary (admins, F13): list, add, approve, reject and CSV upload.
import type { Language, Term, TermKind, TermStatus, TermsImportResult } from "@ignis/contracts";
import { LanguageSelect } from "@ignis/ui";
import { type FormEvent, useCallback, useRef, useState } from "react";
import { type Api, MAX_CSV_BYTES } from "../api.ts";
import { useAction, useLoad } from "../hooks.ts";
import { Failure, Field, Select } from "../parts.tsx";
import { fill, type Text } from "../text.ts";

const KINDS: readonly TermKind[] = [
  "acronym",
  "product",
  "client",
  "jargon",
  "idiom",
  "used_as_is",
];
const STATUSES: readonly TermStatus[] = ["proposed", "approved", "rejected"];

function AddTerm(props: { api: Api; t: Text; onAdded: () => void }) {
  const { api, t } = props;
  const [surface, setSurface] = useState("");
  const [language, setLanguage] = useState<Language>("en");
  const [kind, setKind] = useState<TermKind>("jargon");
  const [meaning, setMeaning] = useState("");
  const [meaningLanguage, setMeaningLanguage] = useState<Language>("pt-BR");
  const [plain, setPlain] = useState("");
  const [missing, setMissing] = useState(false);
  const { busy, error, run } = useAction();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const incomplete = !surface.trim() || !meaning.trim();
    setMissing(incomplete);
    if (incomplete) return;
    const added = await run(async () => {
      await api.addTerm({
        surface: surface.trim(),
        language,
        kind,
        meaning: meaning.trim(),
        meaning_language: meaningLanguage,
        ...(plain.trim() ? { plain: plain.trim() } : {}),
      });
    });
    if (!added) return;
    setSurface("");
    setMeaning("");
    setPlain("");
    props.onAdded();
  };

  return (
    <form className="card" data-form="term" onSubmit={submit} noValidate>
      <h2>{t.addTerm}</h2>
      <Field label={t.surface} name="surface" value={surface} onChange={setSurface} />
      <LanguageSelect
        messages={t}
        label={t.language}
        name="language"
        value={language}
        onChange={setLanguage}
      />
      <Select
        label={t.kind}
        name="kind"
        value={kind}
        options={KINDS.map((value) => [value, t[`kind_${value}`]] as const)}
        onChange={setKind}
      />
      <Field label={t.meaning} name="meaning" value={meaning} onChange={setMeaning} />
      <LanguageSelect
        messages={t}
        label={t.meaningLanguage}
        name="meaning_language"
        value={meaningLanguage}
        onChange={setMeaningLanguage}
      />
      <Field label={t.plain} name="plain" value={plain} onChange={setPlain} />
      {missing && <p role="alert">{t.required}</p>}
      <Failure t={t} code={error} />
      <button type="submit" className="primary" disabled={busy}>
        {t.add}
      </button>
    </form>
  );
}

const REASONS = ["bad_quoting", "columns", "invalid", "exists"] as const;

function reasonText(t: Text, reason: string): string {
  const known = REASONS.find((value) => value === reason);
  return known ? t[`reason_${known}`] : t.reason_other;
}

function Upload(props: { api: Api; t: Text; onImported: () => void }) {
  const { api, t } = props;
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<TermsImportResult | null>(null);
  const [large, setLarge] = useState(false);
  const { busy, error, run } = useAction();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const file = input.current?.files?.[0];
    if (!file) return;
    setResult(null);
    setLarge(file.size > MAX_CSV_BYTES);
    if (file.size > MAX_CSV_BYTES) return;
    // The bytes as they are: the server refuses what is not UTF-8.
    const sent = await run(async () => setResult(await api.importTerms(file)));
    if (sent) props.onImported();
  };

  return (
    <form className="card" data-form="csv" onSubmit={submit}>
      <h2>{t.csvTitle}</h2>
      <p className="hint">{t.csvAbout}</p>
      <label>
        {t.csvFile}
        <input ref={input} name="file" type="file" accept=".csv,text/csv" />
      </label>
      {large && <p role="alert">{t.tooLarge}</p>}
      <Failure t={t} code={error} />
      <button type="submit" className="primary" disabled={busy}>
        {t.csvUpload}
      </button>
      {result && (
        <output data-testid="import-result">
          <p>{fill(t.csvImported, "n", result.imported)}</p>
          {result.skipped.length > 0 && (
            <>
              <h3>{t.csvSkipped}</h3>
              <ul>
                {result.skipped.map(({ line, reason }) => (
                  <li key={line}>
                    {fill(fill(t.csvLine, "n", line), "reason", reasonText(t, reason))}
                  </li>
                ))}
              </ul>
            </>
          )}
        </output>
      )}
    </form>
  );
}

export function Terms(props: { api: Api; t: Text }) {
  const { api, t } = props;
  const [filter, setFilter] = useState<TermStatus | "all">("all");
  const status = filter === "all" ? null : filter;
  const { data, setData, error, reload } = useLoad(
    useCallback(() => api.terms(status, null), [api, status]),
  );
  const action = useAction();

  const decide = (term: Term, decision: "approve" | "reject") =>
    action.run(async () => {
      await api.decideTerm(term.term_id, decision);
      await reload();
    });

  const more = (cursor: string) =>
    action.run(async () => {
      const next = await api.terms(status, cursor);
      setData((page) => page && { ...next, items: [...page.items, ...next.items] });
    });

  return (
    <>
      <AddTerm api={api} t={t} onAdded={reload} />
      <Upload api={api} t={t} onImported={reload} />
      <Select
        label={t.filter}
        name="status"
        value={filter}
        options={[
          ["all", t.filterAll],
          ...STATUSES.map((value) => [value, t[`term_${value}`]] as const),
        ]}
        onChange={setFilter}
      />
      <Failure t={t} code={error} onRetry={reload} />
      <Failure t={t} code={action.error} />
      {!data && !error && <p className="hint">{t.loading}</p>}
      <ul className="rows">
        {data?.items.map((term) => (
          <li key={term.term_id} className="card" data-testid="term">
            <strong lang={term.language}>{term.surface}</strong>
            <span lang={term.meaning_language}>{term.meaning}</span>
            {term.plain !== null && <span lang={term.meaning_language}>{term.plain}</span>}
            <span className="hint">
              {t[`kind_${term.kind}`]} · {t[`term_${term.status}`]}
            </span>
            <div className="row">
              {term.status !== "approved" && (
                <button
                  type="button"
                  data-action="approve"
                  disabled={action.busy}
                  onClick={() => decide(term, "approve")}
                >
                  {t.approve}
                </button>
              )}
              {term.status !== "rejected" && (
                <button
                  type="button"
                  data-action="reject"
                  disabled={action.busy}
                  onClick={() => decide(term, "reject")}
                >
                  {t.reject}
                </button>
              )}
            </div>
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
