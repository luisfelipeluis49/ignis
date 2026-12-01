#!/usr/bin/env bash
# Launches the Tauri 2 desktop app on Linux for local development and testing only (D-143, #79).
# Not for packaging, distribution, or customer launch.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
api_url="http://127.0.0.1:8080"
check_only=false
dry_run=false

usage() {
  cat <<'EOF'
Usage: scripts/dev-desktop.sh [options]

Runs the Tauri desktop shell on Linux for local development and testing only (D-143, #79).

Options:
  --api-url <url>  Local backend URL for health checks (default: http://127.0.0.1:8080)
  --check          Verify prerequisites and local backend reachability without starting Tauri
  --dry-run        Print the planned command and exit
  --help           Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --api-url)
      [[ $# -ge 2 ]] || { echo "error: --api-url requires a value" >&2; exit 2; }
      api_url="${2%/}"
      shift 2
      ;;
    --check)
      check_only=true
      shift
      ;;
    --dry-run)
      dry_run=true
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

export DO_NOT_TRACK=1

if [[ "$(uname -s)" == "Linux" ]] && [[ -z "${BINDGEN_EXTRA_CLANG_ARGS:-}" ]]; then
  if [[ ! -f /usr/include/c++/14/optional ]] && [[ -f /usr/include/c++/13/optional ]]; then
    export BINDGEN_EXTRA_CLANG_ARGS="-isystem /usr/include/c++/13 -isystem /usr/include/x86_64-linux-gnu/c++/13"
  fi
fi

if $dry_run; then
  echo "DRY RUN: Ignis Linux desktop is Tauri dev-only (D-143, #79 — not for customer launch)"
  echo "DRY RUN: api_url=${api_url}"
  echo "DRY RUN: BINDGEN_EXTRA_CLANG_ARGS=${BINDGEN_EXTRA_CLANG_ARGS:-<unset>}"
  echo "DRY RUN: corepack pnpm --filter @ignis/desktop tauri dev"
  exit 0
fi

for bin in cargo corepack pkg-config; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "error: required command not found: $bin" >&2
    exit 1
  fi
done

if [[ "$(uname -s)" == "Linux" ]]; then
  missing_libs=()
  for lib in webkit2gtk-4.1 gtk+-3.0 alsa; do
    if ! pkg-config --exists "$lib"; then
      missing_libs+=("$lib")
    fi
  done
  if [[ ${#missing_libs[@]} -gt 0 ]]; then
    echo "error: missing system pkg-config packages: ${missing_libs[*]}" >&2
    echo "Install Linux dev packages listed in README.md." >&2
    exit 1
  fi
fi

echo "Ignis Linux desktop: local Tauri dev/testing only (D-143, #79 — not for launch)."

backend_ready=true
if command -v curl >/dev/null 2>&1; then
  if curl -fsS --max-time 2 "${api_url}/v1/health" >/dev/null 2>&1; then
    echo "Backend reachable at ${api_url}"
  else
    backend_ready=false
    echo "Warning: backend not reachable at ${api_url}/v1/health (start scripts/dev.sh or scripts/sim-stack.sh up)" >&2
  fi
fi

if [[ -f "${root}/scripts/.sim/signing-key" ]]; then
  echo "Dev token hint (sim stack): scripts/sim-stack.sh magic-link (or SESSION_SIGNING_KEY=\"\$(<scripts/.sim/signing-key)\" corepack pnpm --filter core run dev-token --user usr_ana)"
elif [[ -f "${root}/scripts/.dev/env" ]]; then
  echo "Dev token hint (dev stack): (set -a; . scripts/.dev/env; corepack pnpm --filter core run dev-token --user usr_ana)"
else
  echo "Dev token hint: start scripts/dev.sh or scripts/sim-stack.sh up, then mint a token via corepack pnpm --filter core run dev-token --user usr_ana"
fi

if $check_only; then
  $backend_ready
  exit 0
fi

cd "$root"
exec corepack pnpm --filter @ignis/desktop tauri dev
