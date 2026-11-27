#!/usr/bin/env bash
# Operator script (D-040): a company and its first admin. DATABASE_URL must name the database's
# owner, as for migrate.sh, not the backend's own. Prints the two new ids.
#   DATABASE_URL=... scripts/create-company.sh --name "Acme" --plan pilot|team|enterprise \
#     --domain acme.example --email admin@acme.example --admin-name "Ana" [--region R] \
#     [--native pt-BR] [--learning en]
# The company is of this deployment's region: AWS_REGION, required unless IGNIS_ENV=dev (whose
# default is sa-east-1). Another --region is refused with wrong_region.
# --domain, repeatable, is a verified email domain (D-047): admins add only addresses on them, and
# the first admin's is one. For any other address: add-member.sh.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export DO_NOT_TRACK=1
exec "$root/services/core/node_modules/.bin/bun" --no-env-file --no-install \
  "$root/services/core/src/storage/operator.ts" "$@"
