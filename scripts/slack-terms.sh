#!/usr/bin/env bash
# Operator script (F13): proposes glossary terms from a company's admin-chosen Slack channels, for
# an admin to approve. The channels are the "channels" array (ids) in the metadata of the Nango
# connection, and the app must be invited to each.
#   IGNIS_ENV=... DATABASE_URL=... NANGO_SECRET_KEY=... IGNIS_REPORT_MODEL=... \
#     scripts/slack-terms.sh <company_id> <admin_user_id>
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export DO_NOT_TRACK=1
exec "$root/services/core/node_modules/.bin/bun" --no-env-file --no-install \
  "$root/services/core/src/integrations/slack-run.ts" "$@"
