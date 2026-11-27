#!/usr/bin/env bash
# Writes the subprocessor list, the vendor table of docs/PRIVACY.md and the security answer sheet
# from their sources in docs/security/. With --check it writes nothing and fails if they are out of
# step, a citation does not hold, or the code can call a company that is not listed.
#   scripts/security-docs.sh [--check]
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"

# The pinned Bun; one on PATH only if that is absent.
bun="$root/services/core/node_modules/.bin/bun"
[[ -x "$bun" ]] || bun=bun

exec "$bun" --no-env-file --no-install "$root/scripts/security-docs.ts" "$@"
