#!/usr/bin/env bash
# The M4 demo, no keys: one meeting said through say.sh, then what its person and a colleague can
# read. Fails unless the person has two word cards with the right states ("postpone" used with
# help, "umbrella" hint shown) and a report, and the colleague has none of it.
#
# The report model is the scripted fake of demo-m4.report.json, whose answers are written in
# advance: this shows the wiring, not the quality of any model.
#
# It starts its own dev stack (dev.sh) and removes it at the end. Needs Docker and Node 22.13 or
# newer. Optional: IGNIS_DEMO_PORT (18491), IGNIS_DEMO_PG_PORT (18443),
# IGNIS_DEMO_VALKEY_PORT (18390).
set -euo pipefail
# A deployment of its own region, whatever the shell has.
export AWS_REGION=sa-east-1

root="$(cd "$(dirname "$0")/.." && pwd)"
state="$root/scripts/.dev"
cd "$root"

export PORT="${IGNIS_DEMO_PORT:-18491}"
export IGNIS_PG_PORT="${IGNIS_DEMO_PG_PORT:-18443}"
export IGNIS_VALKEY_PORT="${IGNIS_DEMO_VALKEY_PORT:-18390}"
export COMPOSE_PROJECT_NAME="ignis-demo4-$$"
# Never a real recogniser or model, whatever the caller's environment says. The two hints of this
# demo are the gate's: the judge is not needed.
export IGNIS_ASR_ENGINE=fake
export IGNIS_JUDGE_MODEL=fake
export IGNIS_JUDGE_FALLBACK_MODEL=
export IGNIS_REPORT_MODEL="fake:$root/scripts/demo-m4.report.json"
export IGNIS_HINT_DEADLINE_MS=2000 IGNIS_LISTENER_DEADLINE_MS=3000 IGNIS_CARD_TTL_MS=8000
export IGNIS_UTTERANCE_RETENTION_DAYS=30
api="http://127.0.0.1:$PORT"

fail() {
  echo "demo: $*" >&2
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
  if curl -fs -o /dev/null "$api/v1/ready"; then
    ready=1
    break
  fi
  kill -0 "$dev" 2>/dev/null || fail "dev.sh stopped"
  sleep 1
done
[[ -n "$ready" ]] || fail "the gateway did not become ready"

echo "== demo: a meeting of usr_ana"
scripts/say.sh --script scripts/demo-m4.jsonl --as usr_ana >"$work/cards.jsonl" ||
  fail "say.sh failed"
cards="$(grep -c '"type":"card.shown"' "$work/cards.jsonl" || true)"
((cards == 2)) || fail "expected 2 cards in the meeting, got $cards"

token_of() {
  (
    set -a
    # shellcheck disable=SC1091
    . "$state/env"
    set +a
    services/core/node_modules/.bin/bun --no-env-file --no-install \
      services/core/src/dev/token.ts --user "$1"
  )
}
ANA_TOKEN="$(token_of usr_ana)"
BEN_TOKEN="$(token_of usr_ben)"
export ANA_TOKEN BEN_TOKEN

echo "== demo: after the meeting"
# The program is JavaScript: nothing in it is for the shell to expand. Tokens go in through the
# environment, not the command line.
# shellcheck disable=SC2016
node -e '
  const api = process.argv[1];
  const get = async (path, token) => {
    const response = await fetch(`${api}/v1${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    return { status: response.status, body: await response.json() };
  };
  const check = (ok, what) => {
    if (!ok) throw new Error(what);
  };
  (async () => {
    const { ANA_TOKEN: ana, BEN_TOKEN: ben } = process.env;
    // The slow path works after stop: clients fetch (D-019).
    let words, reports;
    for (let tries = 0; tries < 100; tries++) {
      words = (await get("/me/words", ana)).body.items;
      reports = (await get("/me/reports", ana)).body.items;
      if (words.length === 2 && reports.length === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const states = words.map((w) => `${w.expression}=${w.learning_state}`).sort().join(" ");
    check(states === "postpone=ASSISTED umbrella=DISCOVERED", `usr_ana has: ${states}`);
    console.log(`ok: usr_ana has two cards: ${states}`);
    check(reports.length === 1, `usr_ana has ${reports.length} reports`);
    const path = `/me/reports/${reports[0].report_id}`;
    const report = (await get(path, ana)).body.body;
    check(report.mistakes.length === 1 && report.words_needed.length === 2, "wrong report");
    console.log("ok: usr_ana has a report: 1 mistake, 2 words needed");
    const digest = (await get("/me/digest", ana)).body;
    check(digest.meetings === 1 && digest.moved.length === 2, "wrong digest");
    console.log("ok: usr_ana has a digest of the week");

    check((await get("/me/words", ben)).body.items.length === 0, "usr_ben sees words");
    check((await get("/me/reports", ben)).body.items.length === 0, "usr_ben sees reports");
    check((await get(path, ben)).status === 404, "usr_ben can read the report");
    const other = (await get("/me/digest", ben)).body;
    check(other.meetings === 0 && other.words_needed.length === 0 && other.moved.length === 0,
      "usr_ben sees a digest");
    console.log("ok: usr_ben sees none of it");
  })().catch((error) => {
    console.error(`demo: ${error.message}`);
    process.exit(1);
  });
' "$api"

if grep -E '"event":"(invalid_event|fastpath_failed|queue_failed|queue_error|job_failed)"' \
  "$work/dev.log" >&2; then
  fail "a service reported a fault"
fi
echo "demo: passed"
