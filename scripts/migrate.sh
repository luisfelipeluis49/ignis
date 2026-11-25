#!/usr/bin/env bash
# Applies the database migrations. DATABASE_URL must name a user that may create roles and owns
# the database, not the backend's own. See services/core/src/storage/migrate.ts.
#   DATABASE_URL=... scripts/migrate.sh [--dev-login]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export DO_NOT_TRACK=1
exec "$root/services/core/node_modules/.bin/bun" --no-env-file --no-install \
  "$root/services/core/src/storage/migrate.ts" "$@"
