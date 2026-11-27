// Requests per client address in a fixed window, in this task's memory: a second layer behind
// the firewall's limit, which counts across tasks.
export const WINDOW_MS = 60_000;

export function createLimiter(limit: number, now: () => number = Date.now, maxKeys = 10_000) {
  // In the order the windows began, so the oldest is first.
  const windows = new Map<string, { until: number; count: number }>();

  /** True while the address is within its limit. */
  return (key: string): boolean => {
    const at = now();
    let window = windows.get(key);
    if (!window || window.until <= at) {
      windows.delete(key);
      // Bounded: ended windows go, then the oldest while it is still full.
      for (const [other, old] of windows) {
        if (old.until > at && windows.size < maxKeys) break;
        windows.delete(other);
      }
      window = { until: at + WINDOW_MS, count: 0 };
      windows.set(key, window);
    }
    window.count += 1;
    return window.count <= limit;
  };
}
