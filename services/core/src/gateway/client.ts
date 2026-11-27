// Whether the server may keep what a client's microphone heard (D-085). Windows has no echo
// cancellation yet, so other people's voices can reach the person's microphone and would be kept as
// theirs. `os` is what the app says in session.start; a desktop that does not name a system known to
// cancel echo is treated like Windows.
import type { ClientInfo } from "@ignis/contracts";

export function keepsText({ kind, os }: ClientInfo): boolean {
  const system = os.trim().toLowerCase();
  if (system.startsWith("win")) return false;
  if (kind === "desktop") return /^(macos|linux)\b/.test(system);
  // A phone and a room device: no call audio plays beside their microphone.
  return kind === "phone" || kind === "room";
}
