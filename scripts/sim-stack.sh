#!/usr/bin/env bash
# Starts, inspects, and smoke-tests the full local Docker Compose simulation stack
# (`infra/compose.full.yaml`): postgres, valkey, migrate, gateway, workers, practice, alb, web,
# and directory. Never touches staging or production.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
compose_file="$root/infra/compose.full.yaml"
state="$root/scripts/.sim"
cd "$root"

if [[ -f "$root/scripts/load-dotenv.sh" ]]; then
  # shellcheck disable=SC1091
  . "$root/scripts/load-dotenv.sh"
  load_dotenv "$root/.env"
fi

api_port="${IGNIS_SIM_API_PORT:-8080}"
web_port="${IGNIS_SIM_WEB_PORT:-5173}"
dir_port="${IGNIS_SIM_DIRECTORY_PORT:-8081}"
pg_port="${IGNIS_SIM_PG_PORT:-5432}"
valkey_port="${IGNIS_SIM_VALKEY_PORT:-6379}"

usage() {
  cat <<'EOF'
Usage: scripts/sim-stack.sh <command> [args]

Commands:
  up                    Build and start all containers, run migrations, wait until healthy
  down [-v]             Stop all simulation containers (with -v, remove volumes and scripts/.sim)
  ps                    Show running simulation containers
  logs [service]        Tail logs (optional service: gateway, workers, practice, alb, web, directory, migrate, postgres, valkey)
  magic-link [email]    Request a magic sign-in link (default: usr_ana@dev.invalid) and print its URL
  smoke                 Run end-to-end checks against the running simulation stack
  --help                Show this help message
EOF
}

ensure_state() {
  umask 077
  mkdir -p "$state/exports"
  touch "$state/mail.jsonl"
  chmod 700 "$state" "$state/exports"
  chmod 600 "$state/mail.jsonl"
  if [[ ! -s "$state/signing-key" ]]; then
    if command -v openssl >/dev/null 2>&1; then
      openssl rand -hex 32 > "$state/signing-key"
    else
      node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > "$state/signing-key"
    fi
    chmod 600 "$state/signing-key"
  fi
  SESSION_SIGNING_KEY="$(<"$state/signing-key")"
  export SESSION_SIGNING_KEY
}

compose() {
  docker compose -f "$compose_file" "$@"
}

extract_latest_link_and_token() {
  local target_email="$1"
  local mail_file="$state/mail.jsonl"
  node -e '
const fs = require("node:fs");
const [file, target] = process.argv.slice(1);
if (!fs.existsSync(file)) process.exit(1);
const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/).filter(Boolean);
for (let i = lines.length - 1; i >= 0; i--) {
  let msg;
  try { msg = JSON.parse(lines[i]); } catch { continue; }
  if (msg.to !== target || typeof msg.text !== "string") continue;
  const match = msg.text.match(/https?:\/\/[^\s]+#token=([^\s&]+)/);
  if (match) {
    console.log(JSON.stringify({ url: match[0], token: match[1] }));
    process.exit(0);
  }
}
process.exit(1);
' "$mail_file" "$target_email"
}

request_magic_link_info() {
  local email="${1:-usr_ana@dev.invalid}"
  local mail_file="$state/mail.jsonl"
  local before_lines=0
  if [[ -f "$mail_file" ]]; then
    before_lines="$(wc -l < "$mail_file" | tr -d ' ')"
  fi

  local status
  status="$(curl -sS -o /dev/null -w '%{http_code}' \
    -X POST "http://127.0.0.1:${api_port}/v1/auth/magic-link" \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$email\"}")"
  if [[ "$status" != "202" ]]; then
    echo "error: POST /v1/auth/magic-link returned HTTP $status (expected 202)" >&2
    return 1
  fi

  local tries=0
  while (( tries < 30 )); do
    local now_lines=0
    if [[ -f "$mail_file" ]]; then
      now_lines="$(wc -l < "$mail_file" | tr -d ' ')"
    fi
    if (( now_lines > before_lines )); then
      if out="$(extract_latest_link_and_token "$email" 2>/dev/null)"; then
        printf '%s\n' "$out"
        return 0
      fi
    fi
    sleep 0.1
    tries=$((tries + 1))
  done
  echo "error: timed out waiting for magic-link email in $mail_file" >&2
  return 1
}

cmd="${1:-}"
if [[ -z "$cmd" || "$cmd" == "--help" || "$cmd" == "-h" ]]; then
  usage
  exit 0
fi
shift || true

case "$cmd" in
  up)
    ensure_state
    compose build migrate web directory
    compose up -d --no-build --wait
    echo ""
    echo "Simulation stack is up:"
    echo "  Web app:        http://localhost:${web_port}"
    echo "  API (ALB):      http://localhost:${api_port}  (/v1/practice/* -> practice, * -> gateway)"
    echo "  Directory:      http://localhost:${dir_port}/v1/directory?domain=dev.invalid"
    echo "  Postgres:       127.0.0.1:${pg_port} (ignis_app_dev / ignis)"
    echo "  Valkey:         127.0.0.1:${valkey_port}"
    echo "  Seeded users:   usr_ana@dev.invalid (admin), usr_ben@dev.invalid (member), usr_e2e@dev.invalid (member)"
    echo ""
    echo "Next: scripts/sim-stack.sh magic-link usr_ana@dev.invalid"
    ;;
  down)
    compose down "$@"
    for arg in "$@"; do
      if [[ "$arg" == "-v" || "$arg" == "--volumes" ]]; then
        rm -rf "$state"
      fi
    done
    ;;
  ps)
    compose ps "$@"
    ;;
  logs)
    compose logs -f --tail=100 "$@"
    ;;
  magic-link)
    ensure_state
    email="${1:-usr_ana@dev.invalid}"
    info="$(request_magic_link_info "$email")"
    url="$(printf '%s' "$info" | node -e 'const d = JSON.parse(require("node:fs").readFileSync(0,"utf8")); console.log(d.url);')"
    echo "$url"
    ;;
  smoke)
    ensure_state
    echo "1/7 Checking API gateway health via ALB..."
    curl -fsS "http://127.0.0.1:${api_port}/v1/health" >/dev/null
    echo "2/7 Checking API readiness (Postgres + Valkey)..."
    curl -fsS "http://127.0.0.1:${api_port}/v1/ready" >/dev/null
    echo "3/7 Checking directory health and lookup..."
    curl -fsS "http://127.0.0.1:${dir_port}/v1/health" >/dev/null
    dir_reply="$(curl -fsS "http://127.0.0.1:${dir_port}/v1/directory?domain=dev.invalid")"
    printf '%s' "$dir_reply" | node -e 'const d = JSON.parse(require("node:fs").readFileSync(0,"utf8")); if (d.region !== "sa-east-1" || !d.api_url) process.exit(1);'
    echo "4/7 Checking web SPA and /sign-in fallback..."
    curl -fsS "http://127.0.0.1:${web_port}/" | grep -q '<div id="root">'
    curl -fsS "http://127.0.0.1:${web_port}/sign-in" | grep -q '<div id="root">'
    echo "5/7 Checking magic-link flow, /v1/me, and /v1/company/plan..."
    info="$(request_magic_link_info "usr_ana@dev.invalid")"
    magic_token="$(printf '%s' "$info" | node -e 'const d = JSON.parse(require("node:fs").readFileSync(0,"utf8")); console.log(d.token);')"
    auth_json="$(curl -fsS -X POST "http://127.0.0.1:${api_port}/v1/auth/magic-link/exchange" \
      -H 'Content-Type: application/json' \
      -d "{\"token\":\"$magic_token\"}")"
    bearer="$(printf '%s' "$auth_json" | node -e 'const d = JSON.parse(require("node:fs").readFileSync(0,"utf8")); if (!d.token) process.exit(1); console.log(d.token);')"
    me_json="$(curl -fsS "http://127.0.0.1:${api_port}/v1/me" -H "Authorization: Bearer $bearer")"
    printf '%s' "$me_json" | node -e 'const d = JSON.parse(require("node:fs").readFileSync(0,"utf8")); if (d.email !== "usr_ana@dev.invalid") process.exit(1);'
    plan_json="$(curl -fsS "http://127.0.0.1:${api_port}/v1/company/plan" -H "Authorization: Bearer $bearer")"
    printf '%s' "$plan_json" | node -e 'const d = JSON.parse(require("node:fs").readFileSync(0,"utf8")); if (d.plan !== "enterprise") process.exit(1);'
    echo "6/7 Checking POST /v1/me/practice ALB routing..."
    practice_json="$(curl -fsS -X POST "http://127.0.0.1:${api_port}/v1/me/practice" \
      -H "Authorization: Bearer $bearer" \
      -H 'Content-Type: application/json' \
      -d '{}')"
    printf '%s' "$practice_json" | node -e "const d = JSON.parse(require('node:fs').readFileSync(0,'utf8')); if (!d.stream_url || !d.stream_url.startsWith('ws://127.0.0.1:${api_port}/v1/practice/stream?session=')) process.exit(1);"
    echo "7/7 Checking workers container is running..."
    [[ -n "$(compose ps --status running -q workers)" ]]
    echo "smoke passed: all 7 checks succeeded."
    ;;
  *)
    echo "error: unknown command: $cmd" >&2
    usage >&2
    exit 2
    ;;
esac
