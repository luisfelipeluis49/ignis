#!/usr/bin/env bash
# M5 T0b: Silero VAD and Smart Turn through onnxruntime-node in a Bun worker thread, on 1 CPU
# (AGENTS.md 10.1, D-006 condition 2). Needs Docker, curl and sha256sum. Writes results/*.json.
#   ./run.sh [cpu number to pin to, default 2]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
CPU="${1:-2}"
IMAGE=oven/bun:1.4.5
AS_USER=(--user "$(id -u):$(id -g)" -e HOME=/tmp)

mkdir -p "$HERE/models" "$HERE/results"
list="$(docker run --rm -i "$IMAGE" bun -e \
  'for (const m of await Bun.stdin.json()) console.log(m.file, m.url, m.sha256)' <"$HERE/models.json")"
while read -r file url sha; do
  [ -f "$HERE/models/$file" ] || curl -fsSL -o "$HERE/models/$file" "$url"
  echo "$sha  $HERE/models/$file" | sha256sum -c -
done <<<"$list"

# trustedDependencies is empty, so no install script runs (onnxruntime-node's would fetch CUDA).
docker run --rm "${AS_USER[@]}" -v "$HERE/app:/app" -w /app "$IMAGE" bun install --frozen-lockfile

run() { # result name, then docker CPU flags
  local name="$1"
  shift
  docker run --rm --network none --memory 2g "$@" "${AS_USER[@]}" \
    -e IMAGE_ID="$(docker image inspect "$IMAGE" --format '{{.Id}}')" -e CPU_SETUP="$*" \
    -v "$HERE/app:/app:ro" -v "$HERE/models:/models:ro" -w /app "$IMAGE" \
    bun src/spike.ts >"$HERE/results/$name.json"
  echo "$name done"
}
for i in 1 2 3; do run "pinned-r$i" --cpus=1 "--cpuset-cpus=$CPU"; done
run quota-r1 --cpus=1
