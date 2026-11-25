#!/usr/bin/env bash
# Injects a final transcript into a dev session and prints the transcript.line that comes back.
#   scripts/say.sh "<sentence>" [--as usr_ana] [--source mic|system]
# Exits non-zero if the line does not arrive. Uses the settings written by dev.sh unless
# SESSION_SIGNING_KEY is already set (then IGNIS_API_URL says where the backend is).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -z "${SESSION_SIGNING_KEY:-}" ]]; then
  [[ -r "$root/scripts/.dev/env" ]] || { echo "say: run scripts/dev.sh first" >&2; exit 1; }
  api_url="${IGNIS_API_URL:-}"
  set -a
  # shellcheck disable=SC1091
  . "$root/scripts/.dev/env"
  set +a
  [[ -z "$api_url" ]] || export IGNIS_API_URL="$api_url"
fi

# The Bun pinned in services/core (installed by dev.sh); one on PATH only if that is absent.
bun="$root/services/core/node_modules/.bin/bun"
[[ -x "$bun" ]] || bun=bun

exec "$bun" --no-env-file --no-install "$root/services/core/src/dev/say.ts" "$@"
