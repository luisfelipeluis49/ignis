#!/usr/bin/env bash
# The cross-region check, then format check, init, validate and mocked tests in the Terraform
# container.
# Needs Docker and network access to the Terraform registry. Needs no AWS credentials.
# It never plans against an account and never applies.
set -euo pipefail

dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
image="hashicorp/terraform:1.17.2"

# Usage: tf <docker network> <terraform args...>
# Only init gets a network; everything else runs offline.
tf() {
  local network="$1"
  shift
  docker run --rm --network "$network" \
    --user "$(id -u):$(id -g)" \
    -e HOME=/tmp -e CHECKPOINT_DISABLE=1 \
    -v "$dir":/work -w /work \
    "$image" "$@"
}

"$dir/residency-check.sh"

tf none fmt -check -recursive
tf bridge init -backend=false -input=false -lockfile=readonly
tf none validate
tf none test
