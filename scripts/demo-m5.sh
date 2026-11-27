#!/usr/bin/env bash
# The M5 demo, no keys: a meeting leaves two word cards, then a practice with the practice
# service. Fails unless a target word said unprompted moves its card to REINFORCED, one repeated
# after Ignis does not, a colleague sees nothing, and only one practice is live at a time.
#
# The model, the recogniser, speech synthesis and the turn detector are fakes: this shows the
# wiring, not the quality of anything.
#
# It starts its own dev stack (dev.sh) and removes it at the end. Needs Docker and Node 22.13 or
# newer. Optional: IGNIS_DEMO_PORT (18591; the practice service takes the next one),
# IGNIS_DEMO_PG_PORT (18544), IGNIS_DEMO_VALKEY_PORT (18491).
set -euo pipefail
# A deployment of its own region, whatever the shell has.
export AWS_REGION=sa-east-1

root="$(cd "$(dirname "$0")/.." && pwd)"
state="$root/scripts/.dev"
cd "$root"

export PORT="${IGNIS_DEMO_PORT:-18591}"
export IGNIS_PG_PORT="${IGNIS_DEMO_PG_PORT:-18544}"
export IGNIS_VALKEY_PORT="${IGNIS_DEMO_VALKEY_PORT:-18491}"
export COMPOSE_PROJECT_NAME="ignis-demo5-$$"
# Never a real recogniser or model, whatever the caller's environment says. The two hints of this
# demo are the gate's: the judge is not needed.
export IGNIS_ASR_ENGINE=fake
export IGNIS_JUDGE_MODEL=fake
export IGNIS_JUDGE_FALLBACK_MODEL=
export IGNIS_REPORT_MODEL="fake:$root/scripts/demo-m4.report.json"
export IGNIS_HINT_DEADLINE_MS=2000 IGNIS_LISTENER_DEADLINE_MS=3000 IGNIS_CARD_TTL_MS=8000
export IGNIS_UTTERANCE_RETENTION_DAYS=30
export IGNIS_PRACTICE_MODEL="fake:$root/scripts/demo-m5.practice.json"
export IGNIS_PRACTICE_PORT=$((PORT + 1))
api="http://127.0.0.1:$PORT"

fail() {
  echo "demo: $*" >&2
  exit 1
}

# dev.sh keeps its settings in scripts/.dev, which a running dev stack of this checkout also uses.
[[ ! -e "$state/env" ]] || fail "scripts/.dev exists: stop dev.sh and run scripts/reset.sh first"
curl -fs -o /dev/null "$api/v1/health" && fail "something already answers on $api"

work="$(mktemp -d)"
# An empty directory: the fake turn detector, whatever models were downloaded here.
export IGNIS_VOICE_MODELS_DIR="$work"
dev=
finish() {
  status=$?
  trap - EXIT
  if [[ -n "$dev" ]]; then
    kill "$dev" 2>/dev/null || true
    wait "$dev" 2>/dev/null || true
  fi
  # The services log ids, counts and codes only.
  if ((status)) && [[ -f "$work/dev.log" ]]; then tail -n 40 "$work/dev.log" >&2; fi
  scripts/reset.sh >/dev/null 2>&1 || echo "demo: cleanup of $COMPOSE_PROJECT_NAME failed" >&2
  rm -rf "$work"
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM

echo "== demo: dev stack"
scripts/dev.sh >"$work/dev.log" 2>&1 &
dev=$!
ready=
for _ in $(seq 180); do
  if curl -fs -o /dev/null "$api/v1/ready" &&
    curl -fs -o /dev/null "http://127.0.0.1:$IGNIS_PRACTICE_PORT/v1/health"; then
    ready=1
    break
  fi
  kill -0 "$dev" 2>/dev/null || fail "dev.sh stopped"
  sleep 1
done
[[ -n "$ready" ]] || fail "the services did not become ready"

echo "== demo: a meeting of usr_ana"
scripts/say.sh --script scripts/demo-m4.jsonl --as usr_ana >"$work/cards.jsonl" ||
  fail "say.sh failed"
cards="$(grep -c '"type":"card.shown"' "$work/cards.jsonl" || true)"
((cards == 2)) || fail "expected 2 cards in the meeting, got $cards"

echo "== demo: practice"
(
  set -a
  # shellcheck disable=SC1091
  . "$state/env"
  set +a
  IGNIS_PRACTICE_HTTP="http://127.0.0.1:$IGNIS_PRACTICE_PORT" \
    services/core/node_modules/.bin/bun --no-env-file --no-install scripts/demo-m5.ts
) || fail "the practice failed"

if grep -E '"event":"(invalid_event|fastpath_failed|queue_failed|queue_error|job_failed|socket_error|practice_start_failed|subscribe_failed)"' \
  "$work/dev.log" >&2; then
  fail "a service reported a fault"
fi
echo "demo: passed"
