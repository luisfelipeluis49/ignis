// The spend guard. Before a live run the cost is estimated and added to a running total kept in a
// file; a run that would take the total over the limit does not start. The estimate counts whole
// recordings, silence included, because streaming vendors may bill for the time connected.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BenchError } from "./errors.ts";
import { PRICES } from "./pricing.ts";

export const DEFAULT_LIMIT_USD = 1;
/** The live budget of the whole build (docs/plans/M2.md). */
export const BUILD_CAP_USD = 20;
export const LEDGER = fileURLToPath(new URL("../.spend.json", import.meta.url));

export function estimateUsd(engines: string[], hours: number, keytermRuns: boolean[]): number {
  let usd = 0;
  for (const engine of engines) {
    const price = PRICES[engine];
    if (!price) throw new BenchError(`no price for engine ${engine}: add it before a live run`);
    for (const keyterms of keytermRuns)
      usd += hours * (price.usdPerHour + (keyterms ? price.keytermsUsdPerHour : 0));
  }
  return usd;
}

interface Ledger {
  totalUsd: number;
  runs: { at: string; engines: string[]; usd: number }[];
}

function read(path: string): Ledger {
  if (!existsSync(path)) return { totalUsd: 0, runs: [] };
  try {
    const ledger = JSON.parse(readFileSync(path, "utf8")) as Ledger;
    if (Number.isFinite(ledger.totalUsd) && ledger.totalUsd >= 0 && Array.isArray(ledger.runs))
      return ledger;
  } catch {}
  // Counting an unreadable total as zero would defeat the guard.
  throw new BenchError("the spend file is unreadable: repair it before any live run");
}

/** Records the estimate as spent, or throws. Call before any connection is opened. */
export function reserve(
  estimate: number,
  engines: string[],
  limit = DEFAULT_LIMIT_USD,
  path = LEDGER,
): { before: number; after: number } {
  if (!Number.isFinite(limit) || limit < 0) throw new BenchError("--max-usd must be a number");
  if (limit > BUILD_CAP_USD)
    throw new BenchError(`--max-usd cannot exceed the build cap of US$${BUILD_CAP_USD}`);
  if (!Number.isFinite(estimate) || estimate < 0) throw new BenchError("no valid cost estimate");
  const ledger = read(path);
  const after = ledger.totalUsd + estimate;
  if (after > limit)
    throw new BenchError(
      `refused: estimated US$${estimate.toFixed(2)} plus US$${ledger.totalUsd.toFixed(2)} already spent is over the limit of US$${limit.toFixed(2)} (raise it with --max-usd)`,
    );
  ledger.runs.push({ at: new Date().toISOString(), engines, usd: estimate });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ totalUsd: after, runs: ledger.runs }, null, 2)}\n`);
  renameSync(temporary, path);
  return { before: ledger.totalUsd, after };
}
