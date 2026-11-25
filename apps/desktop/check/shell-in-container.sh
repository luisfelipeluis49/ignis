#!/usr/bin/env bash
# Run by check.sh inside the container, on a writable copy of the repository, after the webview
# has been built into apps/desktop/dist.
set -euo pipefail

step() { printf '\n== shell: %s\n' "$*"; }

cd /cache/shell-src/apps/desktop/src-tauri

step "format"
cargo fmt --check

step "clippy (Linux)"
cargo clippy --locked --all-targets -- -D warnings

step "tests (Linux)"
cargo test --locked

# As `tauri build` compiles it: the webview's files embedded, no development server.
step "build (Linux)"
cargo build --locked --features tauri/custom-protocol

# A display and a session bus that exist only in this container. This proves that the app comes up
# and stays up; it does not look at the panel.
step "the app starts"
status=0
timeout 15 dbus-run-session -- xvfb-run -a "$CARGO_TARGET_DIR/debug/ignis-desktop" \
  >/tmp/shell-run.log 2>&1 || status=$?
if [[ $status -ne 124 ]] || grep -q 'panicked' /tmp/shell-run.log; then
  cat /tmp/shell-run.log
  echo "check: the app did not stay up (exit $status)" >&2
  exit 1
fi
echo "the app ran until it was stopped"
