#!/usr/bin/env bash
# Builds and tests device/roomd in a container, with fake hardware and a fake gateway. Needs only
# Docker on the host. Nothing here runs on a Raspberry Pi or touches the microphone array.
#   device/roomd/check/check.sh
# The repository is mounted read-only; cargo and the builds go to IGNIS_ROOMD_CHECK_CACHE
# (default ~/.cache/ignis-roomd-check). The first run needs the network.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
cache="${IGNIS_ROOMD_CHECK_CACHE:-$HOME/.cache/ignis-roomd-check}"
mkdir -p "$cache/cargo" "$cache/target" "$cache/home"

docker build -q -t ignis-roomd-check "$here" >/dev/null

docker run --rm --user "$(id -u):$(id -g)" \
  -v "$root:/repo:ro" -v "$cache:/cache" \
  -e CARGO_HOME=/cache/cargo -e HOME=/cache/home -e CARGO_TARGET_DIR=/cache/target \
  -w /repo/device/roomd \
  ignis-roomd-check bash /repo/device/roomd/check/in-container.sh

# The unit file, checked where a binary can stand at its path.
docker run --rm -v "$root:/repo:ro" -v "$cache:/cache:ro" ignis-roomd-check bash -euo pipefail -c '
  printf "\n== systemd unit\n"
  install -m 0755 /cache/target/debug/ignis-roomd /usr/local/bin/ignis-roomd
  out="$(systemd-analyze verify /repo/device/roomd/systemd/ignis-roomd.service 2>&1)" ||
    { echo "$out" >&2; exit 1; }
  if grep ignis-roomd <<<"$out"; then exit 1; fi
  echo ok'

printf '\ncheck: all passed\n'
