#!/usr/bin/env bash
# Bootstraps empty Secrets Manager secrets (DATABASE_URL, SESSION_SIGNING_KEY), rotates the
# non-owner backend database role password, and runs the one-off Fargate migration task
# (`--app-login`). Never prints secrets, passwords, or database URLs.
set -euo pipefail

tf_dir="infra/terraform"
db_user="ignis_backend"
init_secrets=false
rotate_db_password=false
run_migrate=false
dry_run=false

usage() {
  cat <<'EOF'
Usage: scripts/aws-provision-secrets.sh [options]

Options:
  --tf-dir <dir>         Terraform directory (default: infra/terraform)
  --db-user <name>       Non-owner DB login role (default: ignis_backend)
  --init-secrets         Populate DATABASE_URL and SESSION_SIGNING_KEY if empty
  --rotate-db-password   Rotate DATABASE_URL password, run migrate --app-login, print ECS rollout commands
  --run-migrate          Run the one-off ECS migrate task (--app-login) and verify exit code 0
  --dry-run              Print planned actions without writing secrets or calling AWS
  --help                 Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tf-dir)
      [[ $# -ge 2 ]] || { echo "error: --tf-dir requires a value" >&2; exit 2; }
      tf_dir="$2"
      shift 2
      ;;
    --db-user)
      [[ $# -ge 2 ]] || { echo "error: --db-user requires a value" >&2; exit 2; }
      db_user="$2"
      shift 2
      ;;
    --init-secrets)
      init_secrets=true
      shift
      ;;
    --rotate-db-password)
      rotate_db_password=true
      shift
      ;;
    --run-migrate)
      run_migrate=true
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

if ! $init_secrets && ! $rotate_db_password && ! $run_migrate; then
  echo "error: specify at least one of --init-secrets, --rotate-db-password, or --run-migrate" >&2
  usage >&2
  exit 2
fi

if [[ -z "$db_user" ]]; then
  echo "error: --db-user must not be empty" >&2
  exit 2
fi

case "$db_user" in
  ignis_admin|postgres|ignis_owner)
    echo "error: --db-user must be a dedicated non-owner login, not '$db_user'" >&2
    exit 2
    ;;
esac

if ! [[ "$db_user" =~ ^[a-z_][a-z0-9_]{0,62}$ ]]; then
  echo "error: --db-user must match ^[a-z_][a-z0-9_]{0,62}$" >&2
  exit 2
fi

if ! $dry_run; then
  for bin in terraform aws jq openssl; do
    if ! command -v "$bin" >/dev/null 2>&1; then
      echo "error: required command not found: $bin" >&2
      exit 1
    fi
  done
fi

tmp_secret_file=""
cleanup() {
  if [[ -n "$tmp_secret_file" && -e "$tmp_secret_file" ]]; then
    rm -f "$tmp_secret_file"
  fi
}
trap cleanup EXIT

make_secret_file() {
  if [[ -n "$tmp_secret_file" && -e "$tmp_secret_file" ]]; then
    rm -f "$tmp_secret_file"
  fi
  tmp_secret_file="$(mktemp)"
  chmod 600 "$tmp_secret_file"
}

tf_output_raw() {
  local key="$1"
  terraform -chdir="$tf_dir" output -raw "$key" 2>/dev/null || true
}

tf_output_json() {
  local key="$1"
  terraform -chdir="$tf_dir" output -json "$key" 2>/dev/null || true
}

aws_region=""
database_address=""
database_url_secret_name=""
session_signing_key_secret_name=""
ecs_cluster_name=""
migrate_task_definition=""
private_subnet_ids=""
workers_security_group_id=""

if $dry_run; then
  if command -v terraform >/dev/null 2>&1 && [[ -d "$tf_dir" ]]; then
    aws_region="$(tf_output_raw aws_region)"
    database_address="$(tf_output_raw database_address)"
    database_url_secret_name="$(tf_output_raw database_url_secret_name)"
    session_signing_key_secret_name="$(tf_output_raw session_signing_key_secret_name)"
    ecs_cluster_name="$(tf_output_raw ecs_cluster_name)"
    migrate_task_definition="$(tf_output_raw migrate_task_definition)"
    if command -v jq >/dev/null 2>&1; then
      subnets_json="$(tf_output_json private_subnet_ids)"
      if [[ -n "$subnets_json" ]]; then
        private_subnet_ids="$(printf '%s' "$subnets_json" | jq -r 'join(",")' 2>/dev/null || true)"
      fi
    fi
    workers_security_group_id="$(tf_output_raw workers_security_group_id)"
  fi

  aws_region="${aws_region:-<aws_region>}"
  database_address="${database_address:-<database_address>}"
  database_url_secret_name="${database_url_secret_name:-<ignis-env/DATABASE_URL>}"
  session_signing_key_secret_name="${session_signing_key_secret_name:-<ignis-env/SESSION_SIGNING_KEY>}"
  ecs_cluster_name="${ecs_cluster_name:-<ecs_cluster_name>}"
  migrate_task_definition="${migrate_task_definition:-<migrate_task_definition>}"
  private_subnet_ids="${private_subnet_ids:-<subnet-a,subnet-b>}"
  workers_security_group_id="${workers_security_group_id:-<sg-workers>}"
else
  [[ -d "$tf_dir" ]] || { echo "error: Terraform directory not found: $tf_dir" >&2; exit 1; }
  aws_region="$(terraform -chdir="$tf_dir" output -raw aws_region)"
  database_address="$(terraform -chdir="$tf_dir" output -raw database_address)"
  database_url_secret_name="$(terraform -chdir="$tf_dir" output -raw database_url_secret_name)"
  session_signing_key_secret_name="$(terraform -chdir="$tf_dir" output -raw session_signing_key_secret_name)"
  ecs_cluster_name="$(terraform -chdir="$tf_dir" output -raw ecs_cluster_name)"
  migrate_task_definition="$(terraform -chdir="$tf_dir" output -raw migrate_task_definition)"
  private_subnet_ids="$(terraform -chdir="$tf_dir" output -json private_subnet_ids | jq -r 'join(",")')"
  workers_security_group_id="$(terraform -chdir="$tf_dir" output -raw workers_security_group_id)"
fi

secret_has_current_version() {
  local secret_id="$1"
  local count
  count="$(aws secretsmanager list-secret-version-ids \
    --region "$aws_region" \
    --secret-id "$secret_id" \
    --query "length(Versions[?contains(VersionStages, 'AWSCURRENT')])" \
    --output text)"
  [[ "$count" =~ ^[0-9]+$ ]] && (( count > 0 ))
}

write_database_url_secret() {
  local password
  password="$(openssl rand -hex 32)"
  make_secret_file
  printf 'postgresql://%s:%s@%s:5432/ignis?sslmode=verify-full&sslrootcert=/etc/ssl/rds-global-bundle.pem' \
    "$db_user" "$password" "$database_address" > "$tmp_secret_file"
  unset password
  aws secretsmanager put-secret-value \
    --region "$aws_region" \
    --secret-id "$database_url_secret_name" \
    --secret-string "file://$tmp_secret_file" >/dev/null
  rm -f "$tmp_secret_file"
}

write_session_signing_key_secret() {
  local key
  key="$(openssl rand -hex 32)"
  make_secret_file
  printf '%s' "$key" > "$tmp_secret_file"
  unset key
  aws secretsmanager put-secret-value \
    --region "$aws_region" \
    --secret-id "$session_signing_key_secret_name" \
    --secret-string "file://$tmp_secret_file" >/dev/null
  rm -f "$tmp_secret_file"
}

execute_migrate_task() {
  local log_group="/ecs/${ecs_cluster_name}/migrate"
  if $dry_run; then
    echo "[dry-run] aws ecs run-task --region $aws_region --cluster $ecs_cluster_name --launch-type FARGATE --task-definition $migrate_task_definition --network-configuration \"awsvpcConfiguration={subnets=[$private_subnet_ids],securityGroups=[$workers_security_group_id],assignPublicIp=DISABLED}\""
    echo "[dry-run] aws ecs wait tasks-stopped --region $aws_region --cluster $ecs_cluster_name --tasks <task_arn>"
    echo "[dry-run] verify container exitCode == 0; check CloudWatch log group $log_group"
    return 0
  fi

  local task_arn exit_code
  task_arn="$(aws ecs run-task \
    --region "$aws_region" \
    --cluster "$ecs_cluster_name" \
    --launch-type FARGATE \
    --task-definition "$migrate_task_definition" \
    --network-configuration "awsvpcConfiguration={subnets=[$private_subnet_ids],securityGroups=[$workers_security_group_id],assignPublicIp=DISABLED}" \
    --query 'tasks[0].taskArn' \
    --output text)"

  if [[ -z "$task_arn" || "$task_arn" == "None" ]]; then
    echo "error: ecs run-task did not return a task ARN" >&2
    exit 1
  fi

  aws ecs wait tasks-stopped \
    --region "$aws_region" \
    --cluster "$ecs_cluster_name" \
    --tasks "$task_arn"

  exit_code="$(aws ecs describe-tasks \
    --region "$aws_region" \
    --cluster "$ecs_cluster_name" \
    --tasks "$task_arn" \
    --query 'tasks[0].containers[0].exitCode' \
    --output text)"

  echo "migrate task finished with exitCode=$exit_code (log group: $log_group)"
  if [[ "$exit_code" != "0" ]]; then
    echo "error: migrate task failed; inspect CloudWatch log group $log_group" >&2
    exit 1
  fi
}

if $init_secrets; then
  if $dry_run; then
    echo "[dry-run] check $database_url_secret_name in $aws_region; if empty, generate 32-byte hex password via mktemp (0600) and put postgresql://$db_user:<redacted>@$database_address:5432/ignis?sslmode=verify-full&sslrootcert=/etc/ssl/rds-global-bundle.pem"
    echo "[dry-run] check $session_signing_key_secret_name in $aws_region; if empty, generate 32-byte hex key via mktemp (0600) and put (never overwrites existing key)"
  else
    if secret_has_current_version "$database_url_secret_name"; then
      echo "$database_url_secret_name already has a value; keeping existing secret"
    else
      write_database_url_secret
      echo "initialized $database_url_secret_name for role $db_user in $aws_region"
    fi

    if secret_has_current_version "$session_signing_key_secret_name"; then
      echo "$session_signing_key_secret_name already has a value; keeping existing secret"
    else
      write_session_signing_key_secret
      echo "initialized $session_signing_key_secret_name in $aws_region"
    fi
  fi
fi

migrated=false

if $rotate_db_password; then
  if $dry_run; then
    echo "[dry-run] generate new 32-byte hex password via mktemp (0600) and update $database_url_secret_name for role $db_user at $database_address"
  else
    write_database_url_secret
    echo "updated $database_url_secret_name with rotated password for role $db_user"
  fi
  execute_migrate_task
  migrated=true
  echo "Roll out services to pick up the rotated secret:"
  for service in gateway workers practice; do
    echo "  aws ecs update-service --region $aws_region --cluster $ecs_cluster_name --service $service --force-new-deployment"
  done
fi

if $run_migrate && ! $migrated; then
  execute_migrate_task
fi
