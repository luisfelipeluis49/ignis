#!/usr/bin/env bash
# Runs a benchmark (AGENTS.md 18). With no track named, the text track runs.
#   scripts/bench.sh [text] [--models <vendor:model>,...] [--baseline <vendor:model>,...]
#   scripts/bench.sh audio [folder] [--engine fake|<name>,...|all]   (see bench/audio/CORPUS.md)
#   scripts/bench.sh wakeword [folder] [--engine fake|<name>,...|all]  (issue #90)
# The defaults (scripted judge, fake recogniser) are offline and need no keys. Live models and
# engines read their key from the environment.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
track=text
if [[ $# -gt 0 && "$1" != --* ]]; then
  track="$1"
  shift
fi
if [[ "$track" != text && "$track" != audio && "$track" != wakeword ]]; then
  echo "usage: scripts/bench.sh [text|audio|wakeword [folder]] [options]" >&2
  exit 2
fi

dir="$track"
entry="src/main.ts"
if [[ "$track" == wakeword ]]; then
  dir="audio"
  entry="src/wakeword-main.ts"
fi

# The pinned Bun; one on PATH only if that is absent.
bun="$root/bench/$dir/node_modules/.bin/bun"
[[ -x "$bun" ]] || bun="$root/services/core/node_modules/.bin/bun"
[[ -x "$bun" ]] || bun=bun

exec "$bun" --no-env-file --no-install "$root/bench/$dir/$entry" "$@"
