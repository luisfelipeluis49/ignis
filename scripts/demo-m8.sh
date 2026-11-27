#!/usr/bin/env bash
# The M8 demo, no keys: a company made by the operator script, with meetings of the last two weeks
# the team view counts written straight into the throwaway database (it only counts whole weeks
# that have ended, D-079, and no route can backdate anything). Fails unless an admin sees this
# month's meetings and most needed expressions with no names, an expression needed by two people (or by all but one)
# is absent, the audit log shows the admin's actions, export and deletion run, and a deactivated
# member can delete but not export (demo-m8.ts).
# Mail and the export store are local fakes.
#
# It starts its own Postgres and Valkey and removes them at the end. Needs Docker and Node 22.13
# or newer. Optional: IGNIS_DEMO_PG_PORT (18843), IGNIS_DEMO_VALKEY_PORT (18890).
set -euo pipefail
# A deployment of its own region, whatever the shell has.
export AWS_REGION=sa-east-1

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

export IGNIS_PG_PORT="${IGNIS_DEMO_PG_PORT:-18843}"
export IGNIS_VALKEY_PORT="${IGNIS_DEMO_VALKEY_PORT:-18890}"
export COMPOSE_PROJECT_NAME="ignis-demo8-$$"
export IGNIS_ENV=dev DO_NOT_TRACK=1
owner="postgresql://ignis:ignis_dev_only@127.0.0.1:$IGNIS_PG_PORT/ignis"

COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm install --frozen-lockfile >/dev/null

# Export files: a person's data, even when made up. Removed at the end.
files="$(mktemp -d)"

finish() {
  status=$?
  trap - EXIT
  rm -rf "$files"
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
IGNIS_DEMO_COMPANY="$(DATABASE_URL="$owner" scripts/create-company.sh --name "Demo" --plan team \
  --domain demo.invalid --email admin@demo.invalid --admin-name "Admin")"
export IGNIS_DEMO_COMPANY

echo "== demo: what the company sees"
SESSION_SIGNING_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
export SESSION_SIGNING_KEY
# IGNIS_DEMO_SEED_URL: the database's superuser, for the backdated rows only.
DATABASE_URL="postgresql://ignis_app_dev:ignis_app_dev_only@127.0.0.1:$IGNIS_PG_PORT/ignis" \
  REDIS_URL="redis://127.0.0.1:$IGNIS_VALKEY_PORT" \
  IGNIS_DEMO_SEED_URL="$owner" IGNIS_DEV_EXPORT_DIR="$files" \
  services/core/node_modules/.bin/bun --no-env-file --no-install scripts/demo-m8.ts
echo "demo: passed"
