// The "export is ready" email's link: `/?job=<id>` (D-073). The id is no secret (only its owner can
// read the job) and leaves the address at once. A magic link signs in from a new tab, so the id
// alone is kept in localStorage: for 24 hours at most, and until it is opened or somebody signs out.

const KEY = "ignis.open_job";
const KEEP_MS = 24 * 3_600_000;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function takeJobId(location: Location, history: History): void {
  if (location.pathname.replace(/\/+$/, "") !== "") return;
  const query = new URLSearchParams(location.search);
  const id = query.get("job");
  if (id === null) return;
  query.delete("job");
  const rest = query.toString();
  history.replaceState(null, "", `${location.pathname}${rest ? `?${rest}` : ""}${location.hash}`);
  if (!ID.test(id)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ id, until: Date.now() + KEEP_MS }));
  } catch {}
}

export function pendingJobId(): string | null {
  try {
    const held = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (held && ID.test(held.id) && held.until > Date.now()) return held.id;
    localStorage.removeItem(KEY);
  } catch {}
  return null;
}

export function forgetJobId(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {}
}
