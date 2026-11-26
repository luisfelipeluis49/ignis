// Fixed-window counters for the requests that need no token (D-036). In Valkey, because the
// gateway runs more than one task. Keys carry hashes, never an address or a token.
import { createHash } from "node:crypto";
import { Redis } from "iovalkey";
import { errorCode, type Log } from "../log.ts";

export const RATE_WINDOW_SECONDS = 15 * 60;

export interface RateLimiter {
  /** Counts one; false when the window already holds `max`. */
  take(key: string, max: number): Promise<boolean>;
  close(): Promise<void>;
}

export const rateKey = (kind: string, value: string): string =>
  `${kind}:${createHash("sha256").update(value).digest("hex")}`;

/** One process only: for tests. */
export function memoryRateLimiter(now: () => number = Date.now): RateLimiter {
  const windows = new Map<string, { until: number; count: number }>();
  return {
    async take(key, max) {
      let window = windows.get(key);
      if (!window || window.until <= now()) {
        window = { until: now() + RATE_WINDOW_SECONDS * 1000, count: 0 };
        windows.set(key, window);
      }
      return ++window.count <= max;
    },
    async close() {},
  };
}

export function valkeyRateLimiter(redisUrl: string, log: Log, prefix = "ignis"): RateLimiter {
  const valkey = new Redis(redisUrl, { maxRetriesPerRequest: 1, commandTimeout: 2000 });
  // Without a listener the event would print its message.
  valkey.on("error", (error: unknown) => log("valkey_error", { code: errorCode(error) }));
  return {
    async take(key, max) {
      const name = `${prefix}:rate:${key}`;
      const done = await valkey
        .multi()
        .set(name, "0", "EX", RATE_WINDOW_SECONDS, "NX")
        .incr(name)
        .exec();
      const [error, count] = done?.[1] ?? [new Error("no reply"), 0];
      if (error) throw error;
      return Number(count) <= max;
    },
    async close() {
      valkey.disconnect();
    },
  };
}
