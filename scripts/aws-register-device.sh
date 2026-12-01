#!/usr/bin/env bash
# Registers or reissues a room device against a private RDS tunnel without printing secrets or
# pairing codes to stdout or CloudWatch Logs (#39, D-061).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
serial=""
reissue_flag=""
region="${AWS_REGION:-sa-east-1}"
secret_prefix="ignis/room-devices"
out_file=""
skip_secrets_manager=false
dry_run=false

usage() {
  cat <<'EOF'
Usage: DATABASE_URL=<owner tunnel URL> scripts/aws-register-device.sh --serial <serial> [options]

Options:
  --serial <id>            Device serial (required, e.g. IGN-ROOM-0001)
  --new-code               Reissue only the single-use pairing code
  --new-secret             Reissue both the device secret and pairing code
  --region <aws-region>    AWS Secrets Manager region (default: $AWS_REGION or sa-east-1)
  --secret-prefix <prefix> Secrets Manager prefix (default: ignis/room-devices)
  --out <path>             Also write {serial, secret?, pairing_code} to a mode-0600 file
  --skip-secrets-manager   Write only --out instead of storing in AWS Secrets Manager
  --dry-run                Print planned actions without calling the database or AWS
  --help                   Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --serial)
      [[ $# -ge 2 ]] || { echo "error: --serial requires a value" >&2; exit 2; }
      serial="$2"
      shift 2
      ;;
    --new-code|--new-secret)
      [[ -z "$reissue_flag" ]] || { echo "error: --new-code and --new-secret are mutually exclusive" >&2; exit 2; }
      reissue_flag="$1"
      shift
      ;;
    --region)
      [[ $# -ge 2 ]] || { echo "error: --region requires a value" >&2; exit 2; }
      region="$2"
      shift 2
      ;;
    --secret-prefix)
      [[ $# -ge 2 ]] || { echo "error: --secret-prefix requires a value" >&2; exit 2; }
      secret_prefix="${2%/}"
      shift 2
      ;;
    --out)
      [[ $# -ge 2 ]] || { echo "error: --out requires a value" >&2; exit 2; }
      out_file="$2"
      shift 2
      ;;
    --skip-secrets-manager)
      skip_secrets_manager=true
      shift
      ;;
    --dry-run)
      dry_run=true
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ -z "$serial" ]] || ! [[ "$serial" =~ ^IGN-[A-Za-z0-9_-]{3,40}$ ]]; then
  echo "error: --serial must match ^IGN-[A-Za-z0-9_-]{3,40}$" >&2
  exit 2
fi

if $skip_secrets_manager && [[ -z "$out_file" ]]; then
  echo "error: --skip-secrets-manager requires --out <path>" >&2
  exit 2
fi

secret_id="${secret_prefix}/${serial}"

if $dry_run; then
  echo "DRY RUN: serial=${serial} reissue=${reissue_flag:-initial} region=${region}"
  if ! $skip_secrets_manager; then
    echo "DRY RUN: would run register-device.sh --out <0600 temp file> and store payload in Secrets Manager (${secret_id}) without printing secrets"
  fi
  if [[ -n "$out_file" ]]; then
    echo "DRY RUN: would write mode-0600 bootstrap JSON to ${out_file}"
  fi
  exit 0
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "error: DATABASE_URL must be set (point it at an SSM/bastion tunnel to private RDS)" >&2
  exit 2
fi

if ! $skip_secrets_manager && ! command -v aws >/dev/null 2>&1; then
  echo "error: required command not found: aws" >&2
  exit 1
fi

tmp_dir="$(mktemp -d)"
tmp_json="${tmp_dir}/unit.json"
chmod 0700 "$tmp_dir"
cleanup() {
  rm -rf "$tmp_dir"
}
trap cleanup EXIT

cmd=("$root/scripts/register-device.sh" --serial "$serial" --out "$tmp_json")
if [[ -n "$reissue_flag" ]]; then
  cmd+=("$reissue_flag")
fi
"${cmd[@]}" >/dev/null

if [[ -n "$out_file" ]]; then
  install -m 0600 "$tmp_json" "$out_file"
fi

if ! $skip_secrets_manager; then
  if aws secretsmanager describe-secret --region "$region" --secret-id "$secret_id" >/dev/null 2>&1; then
    aws secretsmanager put-secret-value \
      --region "$region" \
      --secret-id "$secret_id" \
      --secret-string "file://${tmp_json}" \
      --output json >/dev/null
  else
    aws secretsmanager create-secret \
      --region "$region" \
      --name "$secret_id" \
      --description "Ignis room device bootstrap credentials for ${serial}" \
      --secret-string "file://${tmp_json}" \
      --output json >/dev/null
  fi
  printf '{"serial":"%s","secret_id":"%s","region":"%s"}\n' "$serial" "$secret_id" "$region"
else
  printf '{"serial":"%s","written":"%s"}\n' "$serial" "$out_file"
fi
