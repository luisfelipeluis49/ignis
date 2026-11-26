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

# Empty containers only: no values in code or in state. A human sets each value.
# The database master password is separate and managed by RDS (data.tf).
resource "aws_secretsmanager_secret" "database_url" {
  name        = "${local.name}/DATABASE_URL"
  description = "PostgreSQL connection URL used by the backend"
}

resource "aws_secretsmanager_secret" "session_signing_key" {
  name        = "${local.name}/SESSION_SIGNING_KEY"
  description = "Key that signs session tokens"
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
  # Which key each service is given; null when it has no model.
  service_model_keys = {
    gateway  = try(local.model_key_names[split(":", var.judge_model)[0]], null)
    workers  = try(local.model_key_names[split(":", var.report_model)[0]], null)
    practice = try(local.model_key_names[split(":", var.practice_model)[0]], null)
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
  for_each = toset(compact(values(local.service_model_keys)))

  name        = "${local.name}/${each.key}"
  description = "API key of a model vendor"
}

# Used by ECS to pull the image, write logs and inject secrets.
resource "aws_iam_role" "execution" {
  name               = "${local.name}-execution"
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
      )
    }]
  })
}

# The application's own identity. No permissions until code needs one.
resource "aws_iam_role" "task" {
  name               = "${local.name}-task"
  assume_role_policy = local.ecs_assume_role
}
