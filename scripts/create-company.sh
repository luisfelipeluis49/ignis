#!/usr/bin/env bash
# Operator script (D-040): a company and its first admin. DATABASE_URL must name the database's
# owner, as for migrate.sh, not the backend's own. Prints the two new ids.
#   DATABASE_URL=... scripts/create-company.sh --name "Acme" --plan pilot|team|enterprise \
#     --email admin@acme.example --admin-name "Ana" [--region sa-east-1] [--native pt-BR] \
#     [--learning en]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export DO_NOT_TRACK=1
exec "$root/services/core/node_modules/.bin/bun" --no-env-file --no-install \
  "$root/services/core/src/storage/operator.ts" "$@"
