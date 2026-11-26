#!/usr/bin/env bash
# Operator script (D-047): a person with any address, such as a contractor's, whom an admin may
# not add. DATABASE_URL as for create-company.sh. Prints the two ids.
#   DATABASE_URL=... scripts/add-member.sh --company <id> --email ana@elsewhere.example \
#     --name "Ana" [--role member|admin] [--native pt-BR] [--learning en] [--team T]
set -euo pipefail
exec "$(dirname "$0")/create-company.sh" add-member "$@"
