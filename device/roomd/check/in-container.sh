#!/usr/bin/env bash
# Run by check.sh inside the container, from device/roomd.
set -euo pipefail

step() { printf '\n== %s\n' "$*"; }

step "format"
cargo fmt --check

step "clippy"
cargo clippy --locked --all-targets -- -D warnings

step "tests"
cargo test --locked

step "build"
cargo build --locked

# 8.2: no audio or transcript on disk. The tests run again under strace; the only files that may be
# written are the tests' own token and identity files, in their ignis-roomd-test-* directories.
step "only the token is written to disk"
binary="$(cargo test --locked --test roomd --no-run --message-format=short 2>&1 |
  sed -n 's/.*Executable tests\/roomd.rs (\(.*\))$/\1/p')"
[[ -x "$binary" ]] || { echo "check: test binary not found" >&2; exit 1; }
strace -f -qq -o /tmp/strace.log \
  -e trace=open,openat,openat2,creat,mkdir,mkdirat,rename,renameat,renameat2,link,linkat,symlink,symlinkat,memfd_create \
  "$binary" --test-threads=4 >/tmp/strace-run.log 2>&1 || { cat /tmp/strace-run.log; exit 1; }
grep -qE 'ignis-roomd-test-[0-9-]+/token\.new", [A-Z_|]*O_CREAT' /tmp/strace.log ||
  { echo "check: strace did not see the token written" >&2; exit 1; }
if grep -E 'O_WRONLY|O_RDWR|O_CREAT|\b(creat|mkdir|mkdirat|rename|renameat2?|link|linkat|symlink|symlinkat|memfd_create)\(' /tmp/strace.log |
  grep -vE '"/tmp/ignis-roomd-test-|"/dev/(null|tty)"|"/proc/self/|resumed>'; then
  echo "check: something else was written" >&2
  exit 1
fi
echo "nothing but the token"
