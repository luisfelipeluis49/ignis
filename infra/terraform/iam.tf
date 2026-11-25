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

# The key of the named judge model's vendor, and of no other. No model named: no secret.
locals {
  # The names of AGENTS.md 14.
  judge_key_names = {
    anthropic = "ANTHROPIC_API_KEY"
    google    = "GEMINI_API_KEY"
    openai    = "OPENAI_API_KEY"
  }
  judge_keys = toset([for vendor, key in local.judge_key_names : key if startswith(coalesce(var.judge_model, "unset"), "${vendor}:")])
}

resource "aws_secretsmanager_secret" "judge_api_key" {
  for_each = local.judge_keys

  name        = "${local.name}/${each.key}"
  description = "API key of the judge model's vendor"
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
        [for secret in aws_secretsmanager_secret.judge_api_key : secret.arn],
      )
    }]
  })
}

# The application's own identity. No permissions until code needs one.
resource "aws_iam_role" "task" {
  name               = "${local.name}-task"
  assume_role_policy = local.ecs_assume_role
}
