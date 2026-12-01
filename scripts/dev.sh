#!/usr/bin/env bash
# Starts Postgres and Valkey (infra/compose.yaml) and the backend with fakes. No keys needed.
# Loads .env at the repository root when present (caller env vars take precedence; empty values ignored).
# Runs in the foreground; Ctrl-C stops the backend (the containers stay up: see reset.sh).
# PORT is a dev-only proxy (dev-proxy.mjs) in front of the gateway and the practice service.
# Optional: PORT (8080), IGNIS_PRACTICE_PORT (PORT+1), IGNIS_GATEWAY_PORT (PORT+3), IGNIS_PG_PORT (5432), IGNIS_VALKEY_PORT (6379),
# COMPOSE_PROJECT_NAME (ignis), IGNIS_ASR_ENGINE (fake; deepgram needs DEEPGRAM_API_KEY).
# No web app yet. IGNIS_VOICEPRINTS=true switches voice enrolment on (infra/README.md).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
state="$root/scripts/.dev"
cd "$root"

# Load local .env if present (never overwriting shell variables or exporting empty values).
# shellcheck disable=SC1091
. "$root/scripts/load-dotenv.sh"
load_dotenv "$root/.env"

for tool in node corepack docker; do
  command -v "$tool" >/dev/null || { echo "dev: $tool is required" >&2; exit 1; }
done
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' ||
  { echo "dev: Node.js 22.13 or newer is required" >&2; exit 1; }

export PORT="${PORT:-8080}"
export IGNIS_PG_PORT="${IGNIS_PG_PORT:-5432}"
export IGNIS_VALKEY_PORT="${IGNIS_VALKEY_PORT:-6379}"
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-ignis}"

# Node and corepack only run pnpm: the backend runs on the Bun that this installs.
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm install
bun="$root/services/core/node_modules/.bin/bun"
# No crash reports or telemetry from Bun.
export DO_NOT_TRACK=1

# Dev-only secrets: generated once, readable by this user only, never committed.
umask 077
mkdir -p "$state"
if [[ ! -s "$state/signing-key" ]]; then
  "$bun" --no-env-file -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' >"$state/signing-key"
fi

docker compose -f infra/compose.yaml up -d --wait

export IGNIS_ENV=dev
# This deployment's region: it serves its companies only, the development company too.
export AWS_REGION="${AWS_REGION:-sa-east-1}"
export HOST=127.0.0.1
# Migrations run as the database's owner; the services connect as the application's role, which
# row-level security binds (services/core/src/storage/migrate.ts). Dev-only credentials.
DATABASE_URL="postgresql://ignis:ignis_dev_only@127.0.0.1:$IGNIS_PG_PORT/ignis" \
  scripts/migrate.sh --dev-login
export DATABASE_URL="postgresql://ignis_app_dev:ignis_app_dev_only@127.0.0.1:$IGNIS_PG_PORT/ignis"
export REDIS_URL="redis://127.0.0.1:$IGNIS_VALKEY_PORT"
# deepgram sends the audio to Deepgram and costs money; the default never does.
export IGNIS_ASR_ENGINE="${IGNIS_ASR_ENGINE:-fake}"
export IGNIS_TTS_ENGINE=fake
# Sign-in links: no mail is sent. They are appended to this file, never to a log; reset.sh deletes
# it with the rest.
export IGNIS_DEV_MAIL_FILE="$state/mail.jsonl"
# Export files stay here: nothing is uploaded.
export IGNIS_DEV_EXPORT_DIR="$state/exports"
# The web app's sign-in page (T6 builds it).
export IGNIS_SIGN_IN_URL="${IGNIS_SIGN_IN_URL:-http://localhost:5173/sign-in}"
SESSION_SIGNING_KEY="$(<"$state/signing-key")"
export SESSION_SIGNING_KEY
# Voice recognition is off unless asked for; its key is a dev-only one of its own.
if [[ "${IGNIS_VOICEPRINTS:-}" == true ]]; then
  if [[ ! -s "$state/voiceprint-key" ]]; then
    "$bun" --no-env-file -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' >"$state/voiceprint-key"
  fi
  IGNIS_VOICEPRINT_KEY="$(<"$state/voiceprint-key")"
  export IGNIS_VOICEPRINTS IGNIS_VOICEPRINT_KEY
fi

# Read by say.sh and reset.sh.
cat >"$state/env" <<ENV
IGNIS_ENV=dev
IGNIS_API_URL=http://127.0.0.1:$PORT
SESSION_SIGNING_KEY=$SESSION_SIGNING_KEY
AWS_REGION=$AWS_REGION
COMPOSE_PROJECT_NAME=$COMPOSE_PROJECT_NAME
ENV

pids=()
stop() {
  trap - EXIT
  if ((${#pids[@]})); then kill "${pids[@]}" 2>/dev/null || true; fi
  wait || true
}
trap stop EXIT
trap 'exit 0' INT TERM

# One address for clients, as behind the load balancer (D-021, D-035): the desktop app only sends
# its token to the host and port it signed in to. The proxy on PORT passes practice streams to the
# practice service and everything else to the gateway, which names the caller's Host in
# stream_url. For real turn-taking, first: corepack pnpm --filter @ignis/core models
practice_port="${IGNIS_PRACTICE_PORT:-$((PORT + 1))}"
gateway_port="${IGNIS_GATEWAY_PORT:-$((PORT + 3))}"
unset IGNIS_PRACTICE_URL
for service in gateway workers practice; do
  port="$gateway_port"
  [[ "$service" != practice ]] || port="$practice_port"
  PORT="$port" "$bun" --no-env-file --no-install "services/core/src/$service/main.ts" &
  pids+=($!)
done
node scripts/dev-proxy.mjs "$PORT" "$gateway_port" "$practice_port" &
pids+=($!)

echo "dev: backend starting on http://127.0.0.1:$PORT (then: scripts/say.sh \"hello\")"
# Poll child PIDs so macOS's default Bash 3.2 works (no `wait -n`, #104).
while true; do
  for pid in "${pids[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "dev: a service stopped" >&2
      exit 1
    fi
  done
  sleep 1
done
