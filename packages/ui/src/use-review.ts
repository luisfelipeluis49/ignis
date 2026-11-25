// The person's own words, reports and digest: fetched at launch, after a stop and on demand
// (D-019). Held in memory only, and dropped at sign-out.
import type {
  Digest,
  ErrorBody,
  LearningState,
  Report,
  ReportsPage,
  WordsPage,
} from "@ignis/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CapturePhase, IgnisBridge } from "./bridge.ts";
import { toErrorBody } from "./use-panel.ts";

/**
 * The waits between looks for the report of the meeting that just ended, about two minutes in all.
 * No report is a normal outcome: too few sentences, reports off, or the model did not answer.
 */
export const REPORT_RETRY_MS = [3000, 6000, 12_000, 24_000, 30_000, 45_000];

export interface Resource<T> {
  data: T | null;
  loading: boolean;
  /** The last fetch failed; `data` is what an earlier one gave. */
  error: ErrorBody | null;
}

const EMPTY = { data: null, loading: false, error: null };

function useResource<T>() {
  const [resource, setResource] = useState<Resource<T>>(EMPTY);
  // Only the latest fetch counts, and none from before a reset.
  const latest = useRef(0);

  const load = useCallback(
    async (fetch: () => Promise<T>, merge?: (old: T, next: T) => T): Promise<T | null> => {
      latest.current += 1;
      const mine = latest.current;
      setResource((r) => ({ ...r, loading: true }));
      try {
        const next = await fetch();
        if (mine !== latest.current) return null;
        setResource((r) => ({
          data: merge && r.data !== null ? merge(r.data, next) : next,
          loading: false,
          error: null,
        }));
        return next;
      } catch (error) {
        if (mine === latest.current) {
          setResource((r) => ({ ...r, loading: false, error: toErrorBody(error) }));
        }
        return null;
      }
    },
    [],
  );

  const reset = useCallback(() => {
    latest.current += 1;
    setResource(EMPTY);
  }, []);

  return [resource, load, reset] as const;
}

const append = <P extends { items: unknown[] }>(old: P, next: P): P => ({
  ...next,
  items: [...old.items, ...next.items],
});

export function useReview(bridge: IgnisBridge, signedIn: boolean, phase: CapturePhase) {
  const [words, loadWords, resetWords] = useResource<WordsPage>();
  const [reports, loadReports, resetReports] = useResource<ReportsPage>();
  const [report, loadReport, resetReport] = useResource<Report>();
  const [digest, loadDigest, resetDigest] = useResource<Digest>();
  const [filter, setFilter] = useState<LearningState | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  /** How many meetings have ended while this window was open. */
  const [ended, setEnded] = useState(0);
  const filterNow = useRef(filter);
  const knownReports = useRef<Set<string> | null>(null);
  const wasOn = useRef(false);

  useEffect(() => {
    if (reports.data) knownReports.current = new Set(reports.data.items.map((r) => r.report_id));
  }, [reports.data]);

  const refreshWords = useCallback(() => {
    const state = filterNow.current;
    return loadWords(() => bridge.words(state ? { state } : {}));
  }, [bridge, loadWords]);
  const refreshReports = useCallback(
    () => loadReports(() => bridge.reports({})),
    [bridge, loadReports],
  );
  const refreshDigest = useCallback(() => loadDigest(() => bridge.digest()), [bridge, loadDigest]);
  const refreshAll = useCallback(async () => {
    const [, page] = await Promise.all([refreshWords(), refreshReports(), refreshDigest()]);
    return page;
  }, [refreshWords, refreshReports, refreshDigest]);

  // At launch and at sign-in. At sign-out nothing of the person stays.
  useEffect(() => {
    if (!signedIn) return;
    refreshAll();
    return () => {
      resetWords();
      resetReports();
      resetReport();
      resetDigest();
      setOpenId(null);
      setFilter(null);
      setEnded(0);
      filterNow.current = null;
      knownReports.current = null;
      wasOn.current = false;
    };
  }, [signedIn, refreshAll, resetWords, resetReports, resetReport, resetDigest]);

  useEffect(() => {
    if (phase === "active") {
      wasOn.current = true;
    } else if (phase === "idle" && wasOn.current) {
      wasOn.current = false;
      setEnded((n) => n + 1);
    }
  }, [phase]);

  // After a stop: at once, then until a report that was not there appears, or the waits run out.
  useEffect(() => {
    if (!signedIn || ended === 0) return;
    const before = knownReports.current;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async (attempt: number) => {
      const page = await refreshAll();
      if (!live) return;
      if (before && page?.items.some((r) => !before.has(r.report_id))) return;
      const wait = REPORT_RETRY_MS[attempt];
      if (wait !== undefined) timer = setTimeout(() => look(attempt + 1), wait);
    };
    look(0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [signedIn, ended, refreshAll]);

  return {
    words,
    reports,
    report,
    digest,
    filter,
    openId,
    refreshWords,
    refreshReports,
    refreshDigest,
    filterBy: (state: LearningState | null) => {
      filterNow.current = state;
      setFilter(state);
      // The words of another filter are not shown under this one.
      resetWords();
      refreshWords();
    },
    moreWords: () => {
      const cursor = words.data?.next_cursor;
      if (!cursor || words.loading) return;
      loadWords(() => bridge.words(filter ? { state: filter, cursor } : { cursor }), append);
    },
    moreReports: () => {
      const cursor = reports.data?.next_cursor;
      if (!cursor || reports.loading) return;
      loadReports(() => bridge.reports({ cursor }), append);
    },
    openReport: (report_id: string) => {
      setOpenId(report_id);
      resetReport();
      loadReport(() => bridge.report({ report_id }));
    },
    closeReport: () => setOpenId(null),
    reloadReport: () => {
      if (openId) loadReport(() => bridge.report({ report_id: openId }));
    },
  };
}

export type ReviewState = ReturnType<typeof useReview>;
