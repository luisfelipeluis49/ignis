// The SSO sign-in this browser started (D-081). The flow secret is kept for this tab only, from
// the start until the identity provider sends the browser back, and is used once.
const KEY = "ignis.sso_flow";

/** What the provider sent back. Both null when it refused or sent something incomplete. */
export interface SsoReturned {
  code: string | null;
  state: string | null;
}

/** False: this browser keeps nothing, so a sign-in could not be finished. */
export function saveFlow(flow_secret: string): boolean {
  try {
    sessionStorage.setItem(KEY, flow_secret);
    return true;
  } catch {
    return false;
  }
}

export function readFlow(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function forgetFlow(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}

/**
 * The provider's reply, from `/sign-in?code=…&state=…`. It leaves the address bar and the history
 * at once. Null when this is not such a return.
 */
export function takeSsoReturn(location: Location, history: History): SsoReturned | null {
  if (location.pathname.replace(/\/+$/, "") !== "/sign-in") return null;
  const query = new URLSearchParams(location.search);
  if (!query.has("code") && !query.has("error")) return null;
  history.replaceState(null, "", "/sign-in");
  const code = query.has("error") ? null : query.get("code");
  const state = query.get("state");
  return code && state ? { code, state } : { code: null, state: null };
}
