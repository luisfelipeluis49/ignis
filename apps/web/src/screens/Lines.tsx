// A guest's own kept sentences (D-015, D-091), each with the day it is deleted. Nothing else: no
// meaning, no translation. What it holds is what the person said: on screen only.
import type { GuestLine } from "@ignis/contracts";
import { useCallback, useState } from "react";
import type { Api } from "../api.ts";
import { useAction, useLoad } from "../hooks.ts";
import { Failure } from "../parts.tsx";
import { fill, type Text } from "../text.ts";

export function Lines(props: { api: Api; t: Text }) {
  const { api, t } = props;
  const first = useLoad(useCallback(() => api.lines(null), [api]));
  const [more, setMore] = useState<{ items: GuestLine[]; next: string | null } | null>(null);
  const { busy, error, run } = useAction();
  const items = [...(first.data?.items ?? []), ...(more?.items ?? [])];
  const next = more ? more.next : (first.data?.next_cursor ?? null);
  const older = (cursor: string) =>
    run(async () => {
      const found = await api.lines(cursor);
      setMore((before) => ({
        items: [...(before?.items ?? []), ...found.items],
        next: found.next_cursor,
      }));
    });

  return (
    <section className="card">
      <h2>{t.linesTitle}</h2>
      <p>{t.linesAbout}</p>
      <Failure t={t} code={first.error} onRetry={first.reload} />
      {!first.data && !first.error && <p className="hint">{t.loading}</p>}
      {first.data && !items.length && <p data-testid="no-lines">{t.linesNone}</p>}
      {items.length > 0 && (
        <ul>
          {items.map((line) => (
            <li key={line.segment_id} data-line={line.segment_id}>
              <p lang={line.language}>{line.text}</p>
              <p className="hint">
                <time dateTime={line.at}>{new Date(line.at).toLocaleString(t.dateLocale)}</time>
                {" · "}
                {fill(
                  t.linesExpires,
                  "date",
                  new Date(line.expires_at).toLocaleDateString(t.dateLocale),
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
      <Failure t={t} code={error} />
      {next && (
        <button type="button" data-action="more-lines" disabled={busy} onClick={() => older(next)}>
          {t.linesMore}
        </button>
      )}
    </section>
  );
}
