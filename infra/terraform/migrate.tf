# The one-off database migration (infra/README.md). A human starts it with `aws ecs run-task`; no
# service runs it. It has its own execution role: only it may read the database owner's secret.

locals {
  # RDS generates the master user's password and keeps both in this secret.
  database_master_secret_arn = one(aws_db_instance.this.master_user_secret[*].secret_arn)
}

resource "aws_cloudwatch_log_group" "migrate" {
  name              = "/ecs/${local.name}/migrate"
  retention_in_days = var.log_retention_days
}

resource "aws_iam_role" "migrate_execution" {
  name               = "${local.name}-${var.region}-migrate-execution"
  assume_role_policy = local.ecs_assume_role
}

resource "aws_iam_role_policy_attachment" "migrate_execution" {
  role       = aws_iam_role.migrate_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "migrate_secrets" {
  name = "read-secrets"
  role = aws_iam_role.migrate_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "secretsmanager:GetSecretValue"
      Resource = [local.database_master_secret_arn, aws_secretsmanager_secret.database_url.arn]
    }]
  })
}

resource "aws_ecs_task_definition" "migrate" {
  family                   = "${local.name}-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.task_cpu
  memory                   = var.task_memory
  execution_role_arn       = aws_iam_role.migrate_execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name      = "migrate"
    image     = "${aws_ecr_repository.core.repository_url}:${var.image_tag}"
    essential = true
    command   = ["bun", "--no-env-file", "--no-install", "src/storage/migrate.ts", "--app-login"]

    # No user or password in the URL: they come from PGUSER and PGPASSWORD.
    environment = [
      {
        name  = "DATABASE_URL"
        value = "postgresql://${aws_db_instance.this.address}:5432/${aws_db_instance.this.db_name}?sslmode=verify-full&sslrootcert=/etc/ssl/rds-global-bundle.pem"
      },
      { name = "IGNIS_ENV", value = var.environment },
      { name = "AWS_REGION", value = var.region },
    ]

    secrets = [
      { name = "PGUSER", valueFrom = "${local.database_master_secret_arn}:username::" },
      { name = "PGPASSWORD", valueFrom = "${local.database_master_secret_arn}:password::" },
      { name = "APP_DATABASE_URL", valueFrom = aws_secretsmanager_secret.database_url.arn },
    ]

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.migrate.name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "migrate"
      }
    }
  }])
}
