#!/usr/bin/env bash
# Fails if audio, or a label file of a recording (it holds speech text), is tracked by git.
# The only label files allowed are the made-up ones of bench/audio/sample, marked synthetic.
#   bench/audio/check-no-audio.sh [repository]
set -euo pipefail

cd "${1:-$(dirname "$0")/../..}"
cd "$(git rev-parse --show-toplevel)"
bad=0
report() {
  echo "check-no-audio: $1: $2" >&2
  bad=1
}

while IFS= read -r -d '' file; do
  report "audio must not be committed" "$file"
done < <(git ls-files -z -- ':(icase)*.wav' ':(icase)*.flac' ':(icase)*.mp3' ':(icase)*.ogg' \
  ':(icase)*.opus' ':(icase)*.m4a' ':(icase)*.mp4' ':(icase)*.aac' ':(icase)*.webm' \
  ':(icase)*.pcm' ':(icase)*.aiff' ':(icase)*.caf')

# By name, and by content in case a label file was renamed.
while IFS= read -r -d '' file; do
  if [[ "$file" != bench/audio/sample/* ]]; then
    report "recording labels must not be committed" "$file"
  elif ! grep -Eq '"synthetic": *true' "$file"; then
    report "sample labels must be marked synthetic" "$file"
  fi
done < <({
  git ls-files -z -- ':(icase)*.labels.json'
  git grep -zlE '"format": *"ignis-audio-labels/' -- ':(icase)*.json' ':(icase)*.jsonl' || true
} | sort -zu)

exit "$bad"
