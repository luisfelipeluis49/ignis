#!/usr/bin/env bash
# Builds and tests apps/desktop/crates in a container. Needs only Docker on the host.
#   apps/desktop/check/check.sh
# The repository is mounted read-only; cargo, the ONNX Runtime download and the build go to
# IGNIS_CHECK_CACHE (default ~/.cache/ignis-desktop-check). The first run needs the network.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
cache="${IGNIS_CHECK_CACHE:-$HOME/.cache/ignis-desktop-check}"
mkdir -p "$cache/cargo" "$cache/target" "$cache/home"

docker build -q -t ignis-desktop-check "$here" >/dev/null

docker run --rm --user "$(id -u):$(id -g)" \
  -v "$root:/repo:ro" \
  -v "$cache:/cache" \
  -e CARGO_HOME=/cache/cargo \
  -e CARGO_TARGET_DIR=/cache/target \
  -e HOME=/cache/home \
  -w /repo/apps/desktop/crates \
  ignis-desktop-check bash /repo/apps/desktop/check/in-container.sh
