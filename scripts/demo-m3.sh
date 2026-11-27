#!/usr/bin/env bash
# The M3 demo, no keys: says sentences through say.sh to a dev stack with the scripted fake judge
# of demo-m3.judge.json, and fails unless the expected cards come back: the two demo sentences
# with their suggested sentence (F7), one each of cases 2 and 5 to 9 (7.1), and at most one card
# over the ten minutes of ordinary talk.
#
# The judge's answers are written in advance: this shows the wiring, not the quality or latency of
# any model. The dev "say" path carries no language: the gateway guesses it from the words.
#
# Two ways to run it:
#   - with no dev stack: it starts its own (dev.sh) and removes it at the end;
#   - beside a running one, which must have been started with the judge script:
#       IGNIS_JUDGE_MODEL=fake:<this directory>/demo-m3.judge.json scripts/dev.sh
#     That stack is left running. Its log is not read, so a fault shows only as a missing card.
#
# Needs Docker and Node 22.13 or newer. Optional, for its own stack: IGNIS_DEMO_PORT (18490),
# IGNIS_DEMO_PG_PORT (18442), IGNIS_DEMO_VALKEY_PORT (18389).
set -euo pipefail
# A deployment of its own region, whatever the shell has.
export AWS_REGION=sa-east-1

root="$(cd "$(dirname "$0")/.." && pwd)"
state="$root/scripts/.dev"
how="IGNIS_JUDGE_MODEL=fake:$root/scripts/demo-m3.judge.json scripts/dev.sh"
cd "$root"

fail() {
  echo "demo: $*" >&2
  exit 1
}

work="$(mktemp -d)"
dev=
own=
finish() {
  status=$?
  trap - EXIT
  # Only a stack this script started is stopped and cleared.
  if [[ -n "$own" ]]; then
    if [[ -n "$dev" ]]; then
      kill "$dev" 2>/dev/null || true
      wait "$dev" 2>/dev/null || true
    fi
    # The gateway logs ids, counts and codes only.
    if ((status)) && [[ -f "$work/dev.log" ]]; then tail -n 40 "$work/dev.log" >&2; fi
    scripts/reset.sh >/dev/null 2>&1 || echo "demo: cleanup of $COMPOSE_PROJECT_NAME failed" >&2
  fi
  rm -rf "$work"
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM

start_stack() {
  export PORT="${IGNIS_DEMO_PORT:-18490}"
  export IGNIS_PG_PORT="${IGNIS_DEMO_PG_PORT:-18442}"
  export IGNIS_VALKEY_PORT="${IGNIS_DEMO_VALKEY_PORT:-18389}"
  export COMPOSE_PROJECT_NAME="ignis-demo-$$"
  # Never a real recogniser or model, whatever the caller's environment says.
  export IGNIS_ASR_ENGINE=fake
  export IGNIS_JUDGE_MODEL="fake:$root/scripts/demo-m3.judge.json"
  export IGNIS_JUDGE_FALLBACK_MODEL=
  # The deadlines of AGENTS.md 7.2.
  export IGNIS_HINT_DEADLINE_MS=2000 IGNIS_LISTENER_DEADLINE_MS=3000 IGNIS_CARD_TTL_MS=8000
  local api="http://127.0.0.1:$PORT" ready=
  curl -fs -o /dev/null "$api/v1/health" && fail "something already answers on $api"

  echo "== demo: dev stack"
  own=1
  scripts/dev.sh >"$work/dev.log" 2>&1 &
  dev=$!
  for _ in $(seq 180); do
    if curl -fs -o /dev/null "$api/v1/ready"; then
      ready=1
      break
    fi
    kill -0 "$dev" 2>/dev/null || fail "dev.sh stopped"
    sleep 1
  done
  [[ -n "$ready" ]] || fail "the gateway did not become ready"
}

# dev.sh keeps its settings in scripts/.dev: if they are there, that stack is used.
if [[ -e "$state/env" ]]; then
  api="$(sed -n 's/^IGNIS_API_URL=//p' "$state/env")"
  curl -fs -o /dev/null "$api/v1/ready" ||
    fail "scripts/.dev exists but no stack answers: run scripts/reset.sh, or start $how"
  echo "== demo: using the running dev stack at $api"
  # say.sh then reads where the stack is from scripts/.dev/env.
  unset IGNIS_API_URL SESSION_SIGNING_KEY
else
  start_stack
fi

# expect <name> <signal> <expression> <tier> <suggestion or ""> <say.sh arguments...>
expect() {
  local name="$1" signal="$2" expression="$3" tier="$4" suggestion="$5"
  shift 5
  scripts/say.sh "$@" >"$work/events.jsonl" || fail "$name: say.sh failed"
  # The program is JavaScript: nothing in it is for the shell to expand.
  # shellcheck disable=SC2016
  HOW="$how" node -e '
    const [file, name, signal, expression, tier, suggestion] = process.argv.slice(1);
    const events = require("node:fs").readFileSync(file, "utf8").split("\n").filter(Boolean)
      .map((line) => JSON.parse(line));
    const of = (type) => events.filter((e) => e.type === type).map((e) => e.payload);
    const cards = of("card.shown");
    const [card] = cards;
    const ok = cards.length === 1 && card.signal === signal && card.expression === expression &&
      card.tier === Number(tier) && card.targets.join() === "00000000-0000-7000-8000-0000000000a1" &&
      (!suggestion || of("suggestion.shown").some((s) =>
        s.text === suggestion && s.for_intervention_id === card.intervention_id));
    if (!ok) {
      console.error(`demo: ${name}: expected ${signal} "${expression}" (tier ${tier})`);
      console.error(JSON.stringify(events.filter((e) => e.type !== "transcript.line")));
      console.error(`demo: a running stack must have been started with: ${process.env.HOW}`);
      process.exit(1);
    }
    console.log(`ok: ${name}: ${signal} -> ${expression}${suggestion ? ", with a suggestion" : ""}`);
  ' "$work/events.jsonl" "$name" "$signal" "$expression" "$tier" "$suggestion"
}

echo "== demo: the two demo sentences"
expect "adiar" code_switch postpone 1 "I need to postpone my meeting tomorrow." \
  "I need to adiar my meeting tomorrow."
expect "guarda-chuva" code_switch umbrella 1 "I forgot my umbrella at the office." \
  "I forgot my guarda-chuva at the office."

echo "== demo: cases 2 and 5 to 9, scripted judge"
expect "case 2" says_unknown umbrella 2 "" "How do you say... the thing for the rain?"
expect "case 5" trails_off umbrella 2 "" "It's raining and I forgot my... um..."
expect "case 6" talks_around receipt 2 "" "The paper they give you when you pay."
expect "case 7" restarts postpone 2 "" "We should... we need to... make it later."
expect "case 8" false_friend help 2 "" "I need to attend the client now."
expect "case 9" not_understood budget 2 "" "Sorry, what do you mean?" --source system \
  --before "We need to make the money thing of the project go lower."

echo "== demo: ordinary talk"
talk=bench/fixtures/ordinary-talk.jsonl
scripts/say.sh --script "$talk" >"$work/talk.jsonl" || fail "ordinary talk: say.sh failed"
cards="$(grep -c '"type":"card.shown"' "$work/talk.jsonl" || true)"
echo "ordinary talk: $(grep -c . "$talk") sentences, $cards cards"
((cards <= 1)) || {
  grep card.shown "$work/talk.jsonl" >&2
  fail "ordinary talk showed more than one card"
}

# An event that breaks the contract is dropped by the gateway with only this line.
if [[ -n "$own" ]] && grep -E '"event":"(invalid_event|fastpath_failed)"' "$work/dev.log" >&2; then
  fail "the gateway reported a fault"
fi
echo "demo: passed"
