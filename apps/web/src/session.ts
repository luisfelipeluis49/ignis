// The session token: in memory, and in sessionStorage so that a reload keeps it. Nowhere else.
import type { AuthToken } from "@ignis/contracts";

const KEY = "ignis.session";

const live = (session: AuthToken | null): AuthToken | null =>
  session && Date.parse(session.expires_at) > Date.now() ? session : null;

/** `data_only`: signed in by a deactivated person's data link (D-089). */
type Held = AuthToken & { data_only?: boolean; server?: string };

/** `server`: where this build signs in. A token kept from another one is dropped, never sent. */
export function createSessionStore(server?: string) {
  let held: Held | null = null;
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (typeof stored?.token === "string" && typeof stored.expires_at === "string") {
      if (stored.server === server) held = stored;
      else sessionStorage.removeItem(KEY);
    }
  } catch {}

  return {
    token: (): string | null => live(held)?.token ?? null,
    dataOnly: (): boolean => held?.data_only === true,
    save(session: AuthToken, dataOnly = false): void {
      held = {
        ...session,
        ...(dataOnly ? { data_only: true } : {}),
        ...(server ? { server } : {}),
      };
      try {
        sessionStorage.setItem(KEY, JSON.stringify(held));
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
 * Whether an emailed link is a deactivated person's data link (D-089). Read before the token is
 * taken. It only chooses the page: the server limits what the token opens.
 */
export const isDataLink = (location: Location): boolean =>
  new URLSearchParams(location.hash.slice(1)).get("for") === "data";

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
