#!/usr/bin/env bash
# A practice end to end, no keys and no sound card: the dev stack (fake recogniser, model, speech
# synthesis and turn detector), practice-proxy.mjs in the load balancer's place, and the capture
# library's practice_wav example in the check container, with generated speech as the microphone
# and a fake output as the speakers. Shows the wiring, not the quality of anything. Fails unless
# Ignis's voice is received and played, talking over it interrupts, and every device is released.
#
# Needs Docker, Node 22.13 or newer and Linux. Optional: IGNIS_SMOKE_PORT (18691; the practice
# service takes the next one and the proxy the one after), IGNIS_SMOKE_PG_PORT (18692 + 10000),
# IGNIS_SMOKE_VALKEY_PORT (18694), IGNIS_CHECK_CACHE.
set -euo pipefail

root="$(cd "$(dirname "$0")/../../.." && pwd)"
state="$root/scripts/.dev"
cache="${IGNIS_CHECK_CACHE:-$HOME/.cache/ignis-desktop-check}"
cd "$root"

export PORT="${IGNIS_SMOKE_PORT:-18691}"
export IGNIS_PRACTICE_PORT=$((PORT + 1))
proxy_port=$((PORT + 2))
export IGNIS_PG_PORT="${IGNIS_SMOKE_PG_PORT:-28692}"
export IGNIS_VALKEY_PORT="${IGNIS_SMOKE_VALKEY_PORT:-18694}"
export COMPOSE_PROJECT_NAME="ignis-smoke5-$$"
export IGNIS_ASR_ENGINE=fake
export IGNIS_JUDGE_MODEL=fake
export IGNIS_JUDGE_FALLBACK_MODEL=
export IGNIS_REPORT_MODEL="fake:$root/scripts/demo-m4.report.json"
export IGNIS_PRACTICE_MODEL="fake:$root/scripts/demo-m5.practice.json"
container="ignis-smoke-practice-$$"

fail() {
  echo "smoke: $*" >&2
  exit 1
}

[[ ! -e "$state/env" ]] || fail "scripts/.dev exists: stop dev.sh and run scripts/reset.sh first"

work="$(mktemp -d)"
# An empty directory: the fake turn detector, whatever models were downloaded here.
export IGNIS_VOICE_MODELS_DIR="$work"
dev=
proxy=
finish() {
  status=$?
  trap - EXIT
  docker rm -f "$container" >/dev/null 2>&1 || true
  for pid in $proxy $dev; do
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done
  # The services log ids, counts and codes only.
  if ((status)) && [[ -f "$work/dev.log" ]]; then tail -n 40 "$work/dev.log" >&2; fi
  scripts/reset.sh >/dev/null 2>&1 || echo "smoke: cleanup of $COMPOSE_PROJECT_NAME failed" >&2
  rm -rf "$work"
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM

echo "== smoke: dev stack"
scripts/dev.sh >"$work/dev.log" 2>&1 &
dev=$!
ready=
for _ in $(seq 180); do
  if curl -fs -o /dev/null "http://127.0.0.1:$PORT/v1/ready" &&
    curl -fs -o /dev/null "http://127.0.0.1:$IGNIS_PRACTICE_PORT/v1/health"; then
    ready=1
    break
  fi
  kill -0 "$dev" 2>/dev/null || fail "dev.sh stopped"
  sleep 1
done
[[ -n "$ready" ]] || fail "the services did not become ready"

node apps/desktop/check/practice-proxy.mjs "$proxy_port" "$PORT" "$IGNIS_PRACTICE_PORT" \
  >"$work/proxy.log" 2>&1 &
proxy=$!

IGNIS_TOKEN="$(
  set -a
  # shellcheck disable=SC1091
  . "$state/env"
  set +a
  services/core/node_modules/.bin/bun --no-env-file --no-install services/core/src/dev/token.ts \
    --user usr_ana
)"
export IGNIS_TOKEN

echo "== smoke: practice"
mkdir -p "$cache/cargo" "$cache/target" "$cache/home"
docker build -q -t ignis-desktop-check apps/desktop/check >/dev/null
docker run --rm --name "$container" --network host --user "$(id -u):$(id -g)" \
  -v "$root:/repo:ro" -v "$cache:/cache" \
  -e CARGO_HOME=/cache/cargo -e HOME=/cache/home -e CARGO_TARGET_DIR=/cache/target \
  -e CARGO_PROFILE_DEV_DEBUG -e CARGO_INCREMENTAL \
  -e IGNIS_TOKEN -e API="http://127.0.0.1:$proxy_port" \
  -w /repo/crates/ignis-capture ignis-desktop-check bash -euo pipefail -c '
    cargo build --locked -q -p ignis-capture --example practice_wav
    espeak-ng -v en-us -s 150 -w /tmp/mic.wav \
      "I want to change our meeting. We should postpone it until Friday afternoon."
    # Four seconds of silence first, so that the opening line is heard in full.
    rate="$(od -An -tu4 -j24 -N4 /tmp/mic.wav | tr -d " ")"
    size=$((rate * 2 * 4 + $(stat -c %s /tmp/mic.wav) - 44))
    le32() { printf "%08x" "$1" | sed -E "s/(..)(..)(..)(..)/\\\\x\4\\\\x\3\\\\x\2\\\\x\1/"; }
    {
      head -c 4 /tmp/mic.wav
      printf "%b" "$(le32 $((size + 36)))"
      head -c 40 /tmp/mic.wav | tail -c 32
      printf "%b" "$(le32 "$size")"
      head -c $((rate * 2 * 4)) /dev/zero
      tail -c +45 /tmp/mic.wav
    } >/tmp/late.wav
    run="$CARGO_TARGET_DIR/debug/examples/practice_wav"
    "$run" "$API" /tmp/late.wav
    # Speaks at once, over an output that has not played the opening line yet.
    "$run" "$API" /tmp/mic.wav --hold
  ' >"$work/runs.txt"

cat "$work/runs.txt"
mapfile -t runs <"$work/runs.txt"
[[ ${#runs[@]} == 2 ]] || fail "expected two runs"
value() { sed -E "s/.*(^| )$2=([^ ]*).*/\2/" <<<"$1"; }
for run in "${runs[@]}"; do
  (($(value "$run" lines) > 0)) || fail "Ignis never spoke"
  [[ "$(value "$run" output_open)" == false && "$(value "$run" mic_open)" == false ]] ||
    fail "a device is still held"
  [[ -z "$(value "$run" errors)" ]] || fail "the service reported an error"
done
(($(value "${runs[0]}" played) > 0)) || fail "no audio was played"
(($(value "${runs[1]}" cleared) > 0)) || fail "talking over did not drop the buffered audio"

echo "smoke: passed"
