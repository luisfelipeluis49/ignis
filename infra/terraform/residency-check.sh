#!/usr/bin/env bash
# Stored data stays in its region (D-093): no Terraform file may copy it to another one. This reads
# the *.tf files, modules included, and fails on anything that replicates or copies across regions,
# or that points a resource at a region other than the stack's. A text check: it does not see what
# somebody does in the console, or what a vendor does with data.
set -euo pipefail

dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

forbidden=(
  'replication_configuration'
  'backups_replication'
  'replicate_source_db'
  'global_cluster'
  'global_replication_group'
  'global_table'
  '^[[:space:]]*replica([[:space:]]|\{)'
  'dynamic[[:space:]]+"replica"'
  'snapshot_copy'
  'aws_ami_copy'
  'aws_s3_object_copy'
  'aws_backup_'
  'kms_replica'
  'multi_region'
  'cloudwatch_log_destination'
  'cloudwatch_log_subscription_filter'
  # A second provider is one way for a stack to reach another region.
  '^[[:space:]]*alias[[:space:]]*='
)
pattern="$(IFS='|'; echo "${forbidden[*]}")"

# Prints the offending lines of the given files. A resource's own region argument is the other way
# to another region: only var.region (and the type "string") may follow "region =".
offences() {
  grep -nHE "$pattern" "$@" || true
  grep -nHE '^[[:space:]]*region[[:space:]]*=' "$@" |
    grep -vE 'region[[:space:]]*=[[:space:]]*(var\.region|string)[[:space:]]*$' || true
}

# The check must catch what it is for.
probe="$(mktemp)"
trap 'rm -f "$probe"' EXIT
for sample in \
  'resource "aws_s3_bucket_replication_configuration" "x" {' \
  'resource "aws_db_instance_automated_backups_replication" "x" {' \
  'resource "aws_db_snapshot_copy" "x" {' \
  'resource "aws_backup_plan" "x" {' \
  '  replica {' \
  '  replicate_source_db = "x"' \
  '  region = "us-east-1"' \
  '  alias = "other"'; do
  printf '%s\n' "$sample" >"$probe"
  if [[ -z "$(offences "$probe")" ]]; then
    echo "residency check is broken, it misses: $sample" >&2
    exit 1
  fi
done

mapfile -t files < <(find "$dir" -name '*.tf' -not -path '*/.terraform/*')
found="$(offences "${files[@]}")"
if [[ -n "$found" ]]; then
  echo "Cross-region copy or region override (D-093):" >&2
  echo "$found" >&2
  exit 1
fi
echo "residency check: ${#files[@]} files, no cross-region copies"
