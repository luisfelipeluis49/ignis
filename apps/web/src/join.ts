// The room's join link (D-053): `/join#code=…`. The code is in the fragment, so that no web server
// logs it, and leaves the address at once. It is kept for this tab only, across signing in.

const KEY = "ignis.join";

/** What a room's admin prints or shares; also what a QR code would hold. */
export const joinLink = (origin: string, code: string) =>
  `${origin}/join#code=${encodeURIComponent(code)}`;

export function takeJoinCode(location: Location, history: History): string | null {
  if (location.pathname.replace(/\/+$/, "") !== "/join" || !location.hash) return null;
  const code = new URLSearchParams(location.hash.slice(1)).get("code")?.trim() || null;
  history.replaceState(null, "", "/join");
  if (code) {
    try {
      sessionStorage.setItem(KEY, code);
    } catch {}
  }
  return code;
}

export function pendingJoinCode(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function forgetJoinCode(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}
