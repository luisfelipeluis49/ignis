#!/usr/bin/env bash
# The M6 demo, no keys: a company created by the operator script; two of its members in one
# calendar meeting (a fake calendar); a glossary term added by CSV. Fails unless the term is passed
# to the recogniser as a keyterm, is explained to the listener in the meeting, and each voice is
# transcribed once (demo-m6.ts). Recogniser, calendar, model and mail are fakes.
#
# It starts its own Postgres and Valkey and removes them at the end. Needs Docker and Node 22.13
# or newer. Optional: IGNIS_DEMO_PG_PORT (18643), IGNIS_DEMO_VALKEY_PORT (18690).
set -euo pipefail
# A deployment of its own region, whatever the shell has.
export AWS_REGION=sa-east-1

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

export IGNIS_PG_PORT="${IGNIS_DEMO_PG_PORT:-18643}"
export IGNIS_VALKEY_PORT="${IGNIS_DEMO_VALKEY_PORT:-18690}"
export COMPOSE_PROJECT_NAME="ignis-demo6-$$"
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

echo "== demo: the operator creates a company"
export IGNIS_DEMO_ADMIN=admin@demo.invalid
DATABASE_URL="$owner" scripts/create-company.sh --name "Demo" --plan team --domain demo.invalid \
  --email "$IGNIS_DEMO_ADMIN" --admin-name "Admin"

echo "== demo: the meeting"
SESSION_SIGNING_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
export SESSION_SIGNING_KEY
DATABASE_URL="postgresql://ignis_app_dev:ignis_app_dev_only@127.0.0.1:$IGNIS_PG_PORT/ignis" \
  REDIS_URL="redis://127.0.0.1:$IGNIS_VALKEY_PORT" \
  services/core/node_modules/.bin/bun --no-env-file --no-install scripts/demo-m6.ts
echo "demo: passed"
