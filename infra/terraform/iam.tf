locals {
  ecs_assume_role = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# Empty containers only: no values in code or in state. A human sets each value, separately in
# each region and environment: no secret is shared between them.
# The database master password is separate and managed by RDS (data.tf).
resource "aws_secretsmanager_secret" "database_url" {
  name        = "${local.name}/DATABASE_URL"
  description = "PostgreSQL connection URL used by the backend"
}

resource "aws_secretsmanager_secret" "session_signing_key" {
  name        = "${local.name}/SESSION_SIGNING_KEY"
  description = "Key that signs session tokens of this region only"
}

resource "aws_secretsmanager_secret" "deepgram_api_key" {
  name        = "${local.name}/DEEPGRAM_API_KEY"
  description = "API key of the speech recogniser (Deepgram)"
}

# The keys of the named models' vendors, and of no other. One secret per vendor: the judge and the
# report model may share it. No model named: no secret.
locals {
  # The names of AGENTS.md 14.
  model_key_names = {
    anthropic = "ANTHROPIC_API_KEY"
    google    = "GEMINI_API_KEY"
    openai    = "OPENAI_API_KEY"
  }
  judge_key    = try(local.model_key_names[split(":", var.judge_model)[0]], null)
  report_key   = try(local.model_key_names[split(":", var.report_model)[0]], null)
  practice_key = try(local.model_key_names[split(":", var.practice_model)[0]], null)
  # Which keys each service is given: those of the models it calls.
  service_model_keys = {
    gateway  = distinct([for key in [local.judge_key, local.report_key] : key if key != null])
    workers  = [for key in [local.report_key] : key if key != null]
    practice = [for key in [local.practice_key] : key if key != null]
  }
  # The names of services/core/src/tts/engines.ts. Null while no engine is chosen.
  tts_key_name = try({ cartesia = "CARTESIA_API_KEY", elevenlabs = "ELEVENLABS_API_KEY" }[var.tts_engine], null)
}

resource "aws_secretsmanager_secret" "tts_api_key" {
  for_each = toset(compact([local.tts_key_name]))

  name        = "${local.name}/${each.key}"
  description = "API key of the speech synthesis engine"
}

resource "aws_secretsmanager_secret" "model_api_key" {
  for_each = toset(flatten(values(local.service_model_keys)))

  name        = "${local.name}/${each.key}"
  description = "API key of a model vendor"
}

# The integration service (D-024). Made empty and given to the gateway only when
# integrations_enabled: a human sets the values first.
resource "aws_secretsmanager_secret" "nango" {
  for_each = toset(["NANGO_SECRET_KEY", "NANGO_WEBHOOK_SIGNING_KEY"])

  name        = "${local.name}/${each.key}"
  description = "Key of the integration service (Nango)"
}

# SSO and SCIM (D-029, D-077): WorkOS. Made empty and given to the gateway only when sso_enabled:
# a human sets the values first.
resource "aws_secretsmanager_secret" "workos" {
  for_each = toset(["WORKOS_API_KEY", "WORKOS_CLIENT_ID", "WORKOS_WEBHOOK_SECRET"])

  name        = "${local.name}/${each.key}"
  description = "Setting of the identity service (WorkOS)"
}

# Used by ECS to pull the image, write logs and inject secrets.
resource "aws_iam_role" "execution" {
  name               = "${local.name}-${var.region}-execution"
  assume_role_policy = local.ecs_assume_role
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "execution_secrets" {
  name = "read-secrets"
  role = aws_iam_role.execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = "secretsmanager:GetSecretValue"
      Resource = concat(
        [
          aws_secretsmanager_secret.database_url.arn,
          aws_secretsmanager_secret.session_signing_key.arn,
          aws_secretsmanager_secret.deepgram_api_key.arn,
        ],
        [for secret in aws_secretsmanager_secret.model_api_key : secret.arn],
        [for secret in aws_secretsmanager_secret.tts_api_key : secret.arn],
        [for secret in aws_secretsmanager_secret.nango : secret.arn],
        [for secret in aws_secretsmanager_secret.workos : secret.arn],
      )
    }]
  })
}

# The application's own identity. No permissions; the gateway has its own (email.tf).
resource "aws_iam_role" "task" {
  name               = "${local.name}-${var.region}-task"
  assume_role_policy = local.ecs_assume_role
}

# Data exports (D-078). The gateway only reads, to presign the person's download link; the workers
# write and delete. Both under exports/ only.
resource "aws_iam_role" "workers_task" {
  name               = "${local.name}-${var.region}-workers-task"
  assume_role_policy = local.ecs_assume_role
}

resource "aws_iam_role_policy" "gateway_exports" {
  name = "read-exports"
  role = aws_iam_role.gateway_task.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "s3:GetObject"
      Resource = "${aws_s3_bucket.exports.arn}/exports/*"
    }]
  })
}

resource "aws_iam_role_policy" "workers_exports" {
  name = "write-exports"
  role = aws_iam_role.workers_task.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:PutObject", "s3:DeleteObject"]
      Resource = "${aws_s3_bucket.exports.arn}/exports/*"
    }]
  })
}
