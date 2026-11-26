#!/usr/bin/env bash
# Run by check.sh inside the container, from crates/ignis-capture.
set -euo pipefail

step() { printf '\n== %s\n' "$*"; }

step "format"
cargo fmt --check

step "clippy (Linux)"
cargo clippy --locked --all-targets -- -D warnings
cargo clippy --locked -p ignis-capture --all-targets --no-default-features -- -D warnings

step "tests (Linux, including the real Silero detector and WebRTC echo canceller)"
espeak-ng -v en-us -s 150 -w /tmp/speech.wav \
  "Good morning everyone. I need to postpone our meeting until Friday afternoon."
IGNIS_SPEECH_WAV=/tmp/speech.wav cargo test --locked
cargo test --locked -p ignis-capture --no-default-features

step "example"
cargo build --locked -p ignis-capture --example stream_wav

# Only the standard library of these targets is installed: this type-checks, it does not link or
# run, and needs no Microsoft or Apple SDK. The capture crate is not covered (it builds C code).
for target in x86_64-pc-windows-msvc aarch64-apple-darwin; do
  step "type-check of ignis-capture-platform for $target"
  cargo clippy --locked -p ignis-capture-platform --all-targets --target "$target" -- -D warnings
done

# 6.3 rule 4 and 8.2: no audio on disk. The session tests run again under strace; any call that
# opens a file for writing, or creates, renames or links one, fails the check.
step "nothing is written to disk while audio is processed and sessions run"
# The session tests (socket client) and the audio tests (ONNX Runtime and the echo canceller).
traced() {
  local test="$1" binary
  binary="$(cargo test --locked -p ignis-capture --test "$test" --no-run --message-format=short 2>&1 |
    sed -n "s/.*Executable tests\/$test.rs (\(.*\))$/\1/p")"
  [[ -x "$binary" ]] || { echo "check: $test test binary not found" >&2; exit 1; }
  IGNIS_SPEECH_WAV=/tmp/speech.wav strace -f -qq -o /tmp/strace.log \
    -e trace=open,openat,openat2,creat,mkdir,mkdirat,rename,renameat,renameat2,link,linkat,symlink,symlinkat,memfd_create \
    "$binary" --test-threads=4 >/tmp/strace-run.log 2>&1 || { cat /tmp/strace-run.log; exit 1; }
  grep -q 'openat' /tmp/strace.log || { echo "check: strace saw nothing" >&2; exit 1; }
  if grep -E 'O_WRONLY|O_RDWR|O_CREAT|\b(creat|mkdir|mkdirat|rename|renameat2?|link|linkat|symlink|symlinkat|memfd_create)\(' /tmp/strace.log |
    grep -vE '"/dev/(null|tty)"|"/proc/self/|resumed>'; then
    echo "check: $test touched the file system for writing" >&2
    exit 1
  fi
  echo "$test: no file opened for writing, created or renamed"
}
traced session
traced audio

printf '\ncheck: capture library passed\n'
