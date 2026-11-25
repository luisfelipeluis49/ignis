#!/usr/bin/env bash
# Node-versus-Deno spike (M0 T2). Needs Docker with buildx, openssl, curl and Node >= 22 on the host
# (the host Node only orchestrates; everything measured runs in containers).
#
#   ./run.sh prepare     certificates, model weights, images
#   ./run.sh compat      hard-failure checks (starts Postgres and Valkey, removes them)
#   ./run.sh opusbench   Opus decode cost (decides the library the load test uses)
#   ./run.sh load        3 x (node22, deno-ws, deno-serve, node24) x 5 min, about 70 min
#   ./run.sh ramp        exploratory: more streams, 60 s each; does not decide
#   ./run.sh dev         type-check, test runners, image size, cold start
#   node decide.mjs      tables and verdict
#
# Only containers, networks and images named t2spike-* are created or removed.
# The npm lock is regenerated with `./run.sh lock`.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
NET=t2spike-net

cleanup_services() {
  docker rm -f t2spike-pg t2spike-valkey >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}

lock() {
  docker run --rm --name t2spike-lock --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$ROOT:/repo" \
    -w /repo/bench/runtime-spike/app node:22-slim \
    npm install --package-lock-only --install-links --no-audit --no-fund
}

certs() {
  mkdir -p "$HERE/certs"
  cd "$HERE/certs"
  openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj /CN=t2spike-ca \
    -keyout ca.key -out ca.crt 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -subj /CN=t2spike -keyout server.key -out server.csr 2>/dev/null
  printf 'subjectAltName=DNS:t2spike-pg,DNS:t2spike-valkey\n' >san.ext
  openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 7 \
    -extfile san.ext -out server.crt 2>/dev/null
  # A second CA that signed nothing, to show that verification is enforced.
  openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj /CN=t2spike-other \
    -keyout other.key -out other-ca.crt 2>/dev/null
  chmod 644 ./*.key ./*.crt # throwaway test keys, gitignored
}

models() {
  mkdir -p "$HERE/models"
  cd "$HERE/models"
  curl -fsSL -o silero_vad.onnx \
    https://raw.githubusercontent.com/snakers4/silero-vad/v6.2.1/src/silero_vad/data/silero_vad.onnx
  curl -fsSL -o smart-turn-v3.2-cpu.onnx \
    https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/f766f81d3cfdf7737ac64aad813d91bbfd56bf93/smart-turn-v3.2-cpu.onnx
  sha256sum ./*.onnx | tee "$HERE/results/models.sha256"
}

build() {
  local name base alias
  for spec in "node22 node:22-slim -" \
    "node24 node:24-slim node-v137-napi-v3-linux-x64-glibc-2.36" \
    "deno denoland/deno:2.9.8 node-v147-napi-v3-linux-x64-glibc-2.38"; do
    read -r name base alias <<<"$spec"
    [ "$alias" = - ] && alias=
    docker build -q -t "t2spike-$name" --build-arg "BASE=$base" --build-arg "OPUS_ALIAS=$alias" \
      --build-context "contracts=$ROOT/packages/contracts" "$HERE"
    docker build -q -t "t2spike-$name-dev" --build-arg "BASE=$base" --build-arg OMIT= \
      --build-arg "OPUS_ALIAS=$alias" \
      --build-context "contracts=$ROOT/packages/contracts" "$HERE"
  done
}

services() {
  cleanup_services
  docker network create "$NET" >/dev/null
  docker run -d --name t2spike-pg --network "$NET" -e POSTGRES_PASSWORD=spike \
    -v "$HERE/certs:/certs:ro" --entrypoint sh pgvector/pgvector:pg17 -c '
      cp /certs/server.crt /certs/server.key /var/lib/postgresql/ &&
      chown postgres /var/lib/postgresql/server.* && chmod 600 /var/lib/postgresql/server.key &&
      exec docker-entrypoint.sh postgres -c ssl=on \
        -c ssl_cert_file=/var/lib/postgresql/server.crt \
        -c ssl_key_file=/var/lib/postgresql/server.key' >/dev/null
  docker run -d --name t2spike-valkey --network "$NET" -v "$HERE/certs:/certs:ro" valkey/valkey:8.1 \
    valkey-server --port 6379 --tls-port 6380 --tls-cert-file /certs/server.crt \
    --tls-key-file /certs/server.key --tls-ca-cert-file /certs/ca.crt --tls-auth-clients no >/dev/null
  for _ in $(seq 60); do
    docker exec t2spike-pg pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break
    sleep 1
  done
}

case "${1:-}" in
  lock) lock ;;
  prepare)
    mkdir -p "$HERE/results/logs"
    certs
    models
    build
    ;;
  build) build ;;
  compat)
    trap cleanup_services EXIT
    services
    node "$HERE/host/compat.mjs" "${@:2}"
    ;;
  opusbench) node "$HERE/host/opusbench.mjs" ;;
  load) node "$HERE/host/load.mjs" "${@:2}" ;;
  ramp) node "$HERE/host/load.mjs" ramp ;;
  dev) node "$HERE/host/dev.mjs" ;;
  *)
    sed -n '2,16p' "$0"
    exit 1
    ;;
esac
