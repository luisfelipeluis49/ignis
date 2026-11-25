#!/usr/bin/env bash
# Runs a benchmark (AGENTS.md 18). Only the audio track exists so far.
#   scripts/bench.sh audio [folder] [--engine fake|<name>,...|all]   (see bench/audio/CORPUS.md)
# The default engine is fake and needs no keys. Live engines read their key from the environment.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ "${1:-}" != audio ]]; then
  echo "usage: scripts/bench.sh audio [folder] [--engine ...]" >&2
  exit 2
fi
shift

# The pinned Bun; one on PATH only if that is absent.
bun="$root/bench/audio/node_modules/.bin/bun"
[[ -x "$bun" ]] || bun="$root/services/core/node_modules/.bin/bun"
[[ -x "$bun" ]] || bun=bun

exec "$bun" --no-env-file --no-install "$root/bench/audio/src/main.ts" "$@"
