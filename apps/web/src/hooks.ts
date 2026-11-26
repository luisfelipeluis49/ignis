import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "./api.ts";

const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : "internal");

/** One thing at a time: a double click does one thing. `run` says whether it worked. */
export function useAction(onError?: (code: string) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  const run = async (work: () => Promise<void>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (failure) {
      setError(codeOf(failure));
      onError?.(codeOf(failure));
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return { busy, error, run };
}

/** What a read gave. `reload` reads again; only the latest read counts. */
export function useLoad<T>(read: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setError(null);
    try {
      const next = await read();
      if (mine === latest.current) setData(next);
    } catch (failure) {
      if (mine === latest.current) setError(codeOf(failure));
    }
  }, [read]);

  useEffect(() => {
    // The rows of another filter are not shown under this one.
    setData(null);
    reload();
  }, [reload]);

  return { data, setData, error, reload };
}
