#!/usr/bin/env bash
# The M7 demo, no keys and no hardware: a room device registered by the operator script and played
# by a script over the wire (demo-m7.ts), with four phones around its table. Fails unless each
# private card reaches its own phone only, interpreter mode works both ways, "Ignis, stop" turns it
# off, and a Boardroom says and shows nothing in the room. Recogniser, model and speech are fakes.
#
# It starts its own Postgres and Valkey and removes them at the end. Needs Docker and Node 22.13
# or newer. Optional: IGNIS_DEMO_PG_PORT (18743), IGNIS_DEMO_VALKEY_PORT (18790).
set -euo pipefail
# A deployment of its own region, whatever the shell has.
export AWS_REGION=sa-east-1

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

export IGNIS_PG_PORT="${IGNIS_DEMO_PG_PORT:-18743}"
export IGNIS_VALKEY_PORT="${IGNIS_DEMO_VALKEY_PORT:-18790}"
export COMPOSE_PROJECT_NAME="ignis-demo7-$$"
export IGNIS_ENV=dev DO_NOT_TRACK=1
owner="postgresql://ignis:ignis_dev_only@127.0.0.1:$IGNIS_PG_PORT/ignis"

COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm install --frozen-lockfile >/dev/null

finish() {
  status=$?
  trap - EXIT
  docker compose -f infra/compose.yaml down -v >/dev/null 2>&1 ||
    echo "demo: cleanup of $COMPOSE_PROJECT_NAME failed" >&2
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM

echo "== demo: database"
docker compose -f infra/compose.yaml up -d --wait
DATABASE_URL="$owner" scripts/migrate.sh --dev-login >/dev/null

echo "== demo: the operator creates a company and registers a room device"
IGNIS_DEMO_COMPANY="$(DATABASE_URL="$owner" scripts/create-company.sh --name "Demo" --plan team \
  --domain demo.invalid --email admin@demo.invalid --admin-name "Admin")"
# Holds the device's secret and pairing code: kept in the environment, never printed.
IGNIS_DEMO_UNIT="$(DATABASE_URL="$owner" scripts/register-device.sh --serial IGN-DEMO-0001)"
export IGNIS_DEMO_COMPANY IGNIS_DEMO_UNIT

echo "== demo: the room"
SESSION_SIGNING_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
export SESSION_SIGNING_KEY
DATABASE_URL="postgresql://ignis_app_dev:ignis_app_dev_only@127.0.0.1:$IGNIS_PG_PORT/ignis" \
  REDIS_URL="redis://127.0.0.1:$IGNIS_VALKEY_PORT" \
  services/core/node_modules/.bin/bun --no-env-file --no-install scripts/demo-m7.ts
echo "demo: passed"
