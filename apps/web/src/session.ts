// The session token: in memory, and in sessionStorage so that a reload keeps it. Nowhere else.
import type { AuthToken } from "@ignis/contracts";

const KEY = "ignis.session";

const live = (session: AuthToken | null): AuthToken | null =>
  session && Date.parse(session.expires_at) > Date.now() ? session : null;

export function createSessionStore() {
  let held: AuthToken | null = null;
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (typeof stored?.token === "string" && typeof stored.expires_at === "string") held = stored;
  } catch {}

  return {
    token: (): string | null => live(held)?.token ?? null,
    save(session: AuthToken): void {
      held = session;
      try {
        sessionStorage.setItem(KEY, JSON.stringify(session));
      } catch {}
    },
    clear(): void {
      held = null;
      try {
        sessionStorage.removeItem(KEY);
      } catch {}
    },
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;

/**
 * The token of an emailed link, from the URL fragment. It leaves the address bar and the history
 * at once.
 */
export function takeLinkToken(location: Location, history: History): string | null {
  if (location.pathname.replace(/\/+$/, "") !== "/sign-in" || !location.hash) return null;
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  history.replaceState(null, "", "/sign-in");
  return token;
}
