#!/usr/bin/env bash
# End to end on Linux, no keys: the dev stack (dev.sh: Postgres, Valkey, the gateway with the fake
# recogniser) and the capture library's stream_wav example, in the desktop check container, with
# generated speech as microphone and system audio. Fails unless a transcript.line comes back for
# both. Needs Docker, Node 22.13 or newer and Linux (the container uses the host network, because
# the capture library accepts http:// for this machine only).
#
# It does not look inside the audio path itself. That no audio leaves before session.start or after
# session.stop (F1) is proved by these tests, which this script runs too:
#   crates/ignis-capture/tests/session.rs
#     no_audio_leaves_before_session_start_or_after_session_stop
#     a_stop_while_the_start_is_pending_captures_nothing
#     a_stop_before_the_start_opens_nothing
#   services/core/test/audio.test.ts
#     "hands the recogniser only the audio between session.start and session.stop"
#
# Optional: IGNIS_E2E_PORT (18480), IGNIS_E2E_PG_PORT (18432), IGNIS_E2E_VALKEY_PORT (18379),
# IGNIS_CHECK_CACHE (~/.cache/ignis-desktop-check, shared with apps/desktop/check/check.sh).
# The first run builds the check image and needs the network.
set -euo pipefail
# A deployment of its own region, whatever the shell has.
export AWS_REGION=sa-east-1

root="$(cd "$(dirname "$0")/.." && pwd)"
state="$root/scripts/.dev"
cache="${IGNIS_CHECK_CACHE:-$HOME/.cache/ignis-desktop-check}"
user=usr_e2e
# The UUID that usr_e2e stands for in development (services/core/src/dev/ids.ts).
user_id=00000000-0000-7000-8000-0000000000e2
cd "$root"

export PORT="${IGNIS_E2E_PORT:-18480}"
export IGNIS_PG_PORT="${IGNIS_E2E_PG_PORT:-18432}"
export IGNIS_VALKEY_PORT="${IGNIS_E2E_VALKEY_PORT:-18379}"
export COMPOSE_PROJECT_NAME="ignis-e2e-$$"
# Never a real recogniser, whatever the caller's environment says.
export IGNIS_ASR_ENGINE=fake
api="http://127.0.0.1:$PORT"
container="ignis-e2e-capture-$$"

fail() {
  echo "e2e: $*" >&2
  exit 1
}

# dev.sh keeps its settings in scripts/.dev, which a running dev stack of this checkout also uses.
[[ ! -e "$state/env" ]] || fail "scripts/.dev exists: stop dev.sh and run scripts/reset.sh first"
curl -fs -o /dev/null "$api/v1/health" && fail "something already answers on $api"

work="$(mktemp -d)"
dev=
finish() {
  status=$?
  trap - EXIT
  docker rm -f "$container" >/dev/null 2>&1 || true
  if [[ -n "$dev" ]]; then
    kill "$dev" 2>/dev/null || true
    wait "$dev" 2>/dev/null || true
  fi
  # The gateway logs ids, counts and codes only.
  if ((status)) && [[ -f "$work/dev.log" ]]; then tail -n 40 "$work/dev.log" >&2; fi
  scripts/reset.sh >/dev/null 2>&1 || echo "e2e: cleanup of $COMPOSE_PROJECT_NAME failed" >&2
  rm -rf "$work"
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM

echo "== e2e: dev stack"
scripts/dev.sh >"$work/dev.log" 2>&1 &
dev=$!
ready=
for _ in $(seq 180); do
  if curl -fs -o /dev/null "$api/v1/ready"; then
    ready=1
    break
  fi
  kill -0 "$dev" 2>/dev/null || fail "dev.sh stopped"
  sleep 1
done
[[ -n "$ready" ]] || fail "the gateway did not become ready"

echo "== e2e: no audio outside start and stop (gateway side)"
(cd services/core && ./node_modules/.bin/bun --no-env-file --no-install test test/audio.test.ts \
  -t "only the audio between session.start and session.stop")

IGNIS_TOKEN="$(
  set -a
  # shellcheck disable=SC1091
  . "$state/env"
  set +a
  services/core/node_modules/.bin/bun --no-env-file --no-install services/core/src/dev/token.ts --user "$user"
)"
export IGNIS_TOKEN

echo "== e2e: capture library against the gateway"
mkdir -p "$cache/cargo" "$cache/target" "$cache/home"
docker build -q -t ignis-desktop-check apps/desktop/check >/dev/null
# The token goes in through the environment, not the command line.
docker run --rm --name "$container" --network host --user "$(id -u):$(id -g)" \
  -v "$root:/repo:ro" -v "$cache:/cache" \
  -e CARGO_HOME=/cache/cargo -e HOME=/cache/home -e CARGO_TARGET_DIR=/cache/target \
  -e CARGO_PROFILE_DEV_DEBUG -e CARGO_INCREMENTAL \
  -e IGNIS_TOKEN -e API="$api" \
  -w /repo/crates/ignis-capture ignis-desktop-check bash -euo pipefail -c '
    # The F1 tests of the capture library, by exact name; each must have run.
    for name in no_audio_leaves_before_session_start_or_after_session_stop \
      a_stop_while_the_start_is_pending_captures_nothing \
      a_stop_before_the_start_opens_nothing; do
      out="$(cargo test --locked -p ignis-capture --test session -- --exact "$name" 2>&1)" ||
        { echo "$out" >&2; exit 1; }
      grep -q "^test $name \.\.\. ok" <<<"$out" || { echo "e2e: test $name did not run" >&2; exit 1; }
      echo "ok: $name" >&2
    done
    cargo build --locked -p ignis-capture --example stream_wav
    espeak-ng -v en-us -s 150 -w /tmp/mic.wav \
      "Good morning everyone. I need to postpone our meeting until Friday."
    # The other side speaks after the microphone, so that the echo canceller sees no double talk.
    espeak-ng -v en-gb -s 150 -w /tmp/other.wav \
      "That works for me. Please send the new time to the whole team."
    # Six seconds of silence before it (PCM16 mono, the format espeak-ng writes).
    rate="$(od -An -tu4 -j24 -N4 /tmp/other.wav | tr -d " ")"
    size=$((rate * 2 * 6 + $(stat -c %s /tmp/other.wav) - 44))
    le32() { printf "%08x" "$1" | sed -E "s/(..)(..)(..)(..)/\\\\x\4\\\\x\3\\\\x\2\\\\x\1/"; }
    {
      head -c 4 /tmp/other.wav
      printf "%b" "$(le32 $((size + 36)))"
      head -c 40 /tmp/other.wav | tail -c 32
      printf "%b" "$(le32 "$size")"
      head -c $((rate * 2 * 6)) /dev/zero
      tail -c +45 /tmp/other.wav
    } >/tmp/system.wav
    "$CARGO_TARGET_DIR/debug/examples/stream_wav" --server "$API" /tmp/mic.wav --system /tmp/system.wav
  ' >"$work/lines.jsonl"

echo "== e2e: transcript lines"
# The program is JavaScript: nothing in it is for the shell to expand.
# shellcheck disable=SC2016
node -e '
  const [file, user] = process.argv.slice(1);
  const lines = require("node:fs").readFileSync(file, "utf8").split("\n").filter(Boolean)
    .map((line) => JSON.parse(line));
  const finals = lines.filter((e) => e.type === "transcript.line" && e.payload.final);
  const mic = finals.filter((e) => e.payload.speaker.user_id === user);
  const system = finals.filter((e) => e.payload.speaker.user_id === null &&
    /^Other speaker \d+$/.test(e.payload.speaker.label));
  console.log(`${lines.length} lines; final: ${mic.length} mic, ${system.length} system`);
  if (!mic.length || !system.length) {
    console.error("e2e: a final transcript.line is missing for mic or system");
    process.exit(1);
  }
' "$work/lines.jsonl" "$user_id"

echo "e2e: passed"
