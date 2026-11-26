#!/usr/bin/env bash
# Cross-builds ignis-roomd for aarch64 Linux (the room device's Compute Module 5, Debian 13) in a
# container. It shows that it compiles and links; nothing is run on that architecture.
#   device/roomd/check/cross.sh
# Cache: IGNIS_ROOMD_CHECK_CACHE, as check.sh.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
cache="${IGNIS_ROOMD_CHECK_CACHE:-$HOME/.cache/ignis-roomd-check}"
mkdir -p "$cache/cargo" "$cache/target-aarch64" "$cache/home"

docker build -q -t ignis-roomd-cross -f "$here/Dockerfile.cross" "$here" >/dev/null

docker run --rm --user "$(id -u):$(id -g)" \
  -v "$root:/repo:ro" -v "$cache:/cache" \
  -e CARGO_HOME=/cache/cargo -e HOME=/cache/home -e CARGO_TARGET_DIR=/cache/target-aarch64 \
  -w /repo/device/roomd \
  ignis-roomd-cross bash -euo pipefail -c '
    cargo build --locked --release --target aarch64-unknown-linux-gnu
    file "$CARGO_TARGET_DIR/aarch64-unknown-linux-gnu/release/ignis-roomd"'
