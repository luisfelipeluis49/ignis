#!/usr/bin/env bash
# Injects final transcripts into a dev session and prints the transcript.line, card.shown and
# suggestion.shown events that come back.
#   scripts/say.sh "<sentence>" [--as usr_ana] [--source mic|system] [--before "<sentence>"]
#   scripts/say.sh --script <file.jsonl> [--as usr_ana]     (prints cards and suggestions only)
# Exits non-zero if a line does not arrive. Uses the settings written by dev.sh unless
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

exec "$bun" --no-env-file --no-install "$root/scripts/say.ts" "$@"
