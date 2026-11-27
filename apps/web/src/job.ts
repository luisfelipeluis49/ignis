// The "export is ready" email's link: `/?job=<id>` (D-073). The id is no secret (only its owner can
// read the job) and leaves the address at once. Like the room's join code, it is kept for this tab
// only, across signing in.

const KEY = "ignis.open_job";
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
    sessionStorage.setItem(KEY, id);
  } catch {}
}

export function pendingJobId(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function forgetJobId(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}
