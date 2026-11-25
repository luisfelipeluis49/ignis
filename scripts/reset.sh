#!/usr/bin/env bash
# Clears dev data: removes the dev containers and their volume, and the generated secrets.
# Stop dev.sh first (sessions live in the backend's memory).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
state="$root/scripts/.dev"
if [[ -z "${COMPOSE_PROJECT_NAME:-}" && -r "$state/env" ]]; then
  COMPOSE_PROJECT_NAME="$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$state/env")"
fi
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-ignis}"

docker compose -f "$root/infra/compose.yaml" down --volumes
rm -rf "$state"
echo "reset: dev data of project $COMPOSE_PROJECT_NAME cleared"
