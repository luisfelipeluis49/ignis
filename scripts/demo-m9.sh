#!/usr/bin/env bash
# The M9 demo, no keys. Fails unless (demo-m9.ts) a deployment refuses another region's company and
# another region's token, the region directory answers for a listed domain and 404s others, and
# report and audit retention can be set by an Enterprise company only and are applied by the purge;
# the Terraform mocked tests pass; and the security documents are in step with their sources.
# "Answered without engineering changes" stays a human check.
#
# It starts its own Postgres and Valkey and removes them at the end. Needs Docker and Node 22.13
# or newer. The Terraform step is infra/terraform/check.sh, which needs a Terraform image and the
# registry (network), nothing applied: IGNIS_DEMO_TERRAFORM=skip leaves it out, as CI does (it has
# its own job). Optional: IGNIS_DEMO_PG_PORT (18943), IGNIS_DEMO_VALKEY_PORT (18990).
set -euo pipefail
# The deployment under demonstration, whatever the shell has.
export AWS_REGION=sa-east-1

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

export IGNIS_PG_PORT="${IGNIS_DEMO_PG_PORT:-18943}"
export IGNIS_VALKEY_PORT="${IGNIS_DEMO_VALKEY_PORT:-18990}"
export COMPOSE_PROJECT_NAME="ignis-demo9-$$"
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

# create <name> <plan> [flags]: prints the new company's and admin's ids.
create() {
  local name="$1" plan="$2"
  shift 2
  DATABASE_URL="$owner" scripts/create-company.sh --name "$name" --plan "$plan" \
    --domain "$name.invalid" --email "admin@$name.invalid" --admin-name "Admin" "$@"
}

echo "== demo: the operator creates companies"
IGNIS_DEMO_ENTERPRISE="$(create enterprise enterprise)"
IGNIS_DEMO_TEAM="$(create team team)"
# A company of another region in this database, as a misplaced one would be.
IGNIS_DEMO_FAR="$(AWS_REGION=us-east-1 create faraway enterprise)"
export IGNIS_DEMO_ENTERPRISE IGNIS_DEMO_TEAM IGNIS_DEMO_FAR
if refused="$(create wrong team --region us-east-1 2>&1)"; then
  echo "demo: the operator created another region's company" >&2
  exit 1
fi
grep -q wrong_region <<<"$refused" || {
  echo "demo: the operator did not refuse with wrong_region" >&2
  exit 1
}
echo "ok: the sa-east-1 operator refuses to create a us-east-1 company (wrong_region)"

echo "== demo: regions, the directory and retention"
SESSION_SIGNING_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
export SESSION_SIGNING_KEY
# IGNIS_DEMO_SEED_URL: the database's superuser, for the backdated rows only.
DATABASE_URL="postgresql://ignis_app_dev:ignis_app_dev_only@127.0.0.1:$IGNIS_PG_PORT/ignis" \
  REDIS_URL="redis://127.0.0.1:$IGNIS_VALKEY_PORT" IGNIS_DEMO_SEED_URL="$owner" \
  services/core/node_modules/.bin/bun --no-env-file --no-install scripts/demo-m9.ts

if [[ "${IGNIS_DEMO_TERRAFORM:-}" == skip ]]; then
  echo "== demo: Terraform tests skipped (IGNIS_DEMO_TERRAFORM=skip)"
else
  echo "== demo: Terraform, mocked tests (sa-east-1 and us-east-1)"
  infra/terraform/check.sh
fi

echo "== demo: the security answer sheet and subprocessor list"
scripts/security-docs.sh --check
echo "demo: passed"
