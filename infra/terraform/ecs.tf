resource "aws_ecr_repository" "core" {
  name                 = "${local.name}/core"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }
}

# Logs carry ids, lengths and timings, never user text (AGENTS.md 17.6).
resource "aws_cloudwatch_log_group" "service" {
  for_each = local.services

  name              = "/ecs/${local.name}/${each.key}"
  retention_in_days = var.log_retention_days
}

resource "aws_ecs_cluster" "this" {
  name = local.name
}

resource "aws_ecs_task_definition" "service" {
  for_each = local.services

  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.task_cpu
  memory                   = var.task_memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([merge(
    {
      name      = each.key
      image     = "${aws_ecr_repository.core.repository_url}:${var.image_tag}"
      essential = true

      portMappings = [for p in [var.container_port] : { containerPort = p, protocol = "tcp" } if each.key == "gateway"]

      # Names from AGENTS.md 14.
      environment = concat(
        [
          { name = "IGNIS_ENV", value = "staging" },
          { name = "AWS_REGION", value = var.region },
          { name = "REDIS_URL", value = "rediss://${aws_elasticache_replication_group.this.primary_endpoint_address}:6379" },
          { name = "IGNIS_ASR_ENGINE", value = "deepgram" },
          { name = "IGNIS_TTS_ENGINE", value = "fake" },
        ],
        [for model in [var.judge_model] : { name = "IGNIS_JUDGE_MODEL", value = model } if model != null && each.key == "gateway"],
        [for model in [var.report_model] : { name = "IGNIS_REPORT_MODEL", value = model } if model != null && each.key == "workers"],
      )

      # Only the gateway calls the recogniser and the judge, and only the workers the report
      # model: each gets only its own keys.
      secrets = concat(
        [
          { name = "DATABASE_URL", valueFrom = aws_secretsmanager_secret.database_url.arn },
          { name = "SESSION_SIGNING_KEY", valueFrom = aws_secretsmanager_secret.session_signing_key.arn },
        ],
        [for arn in [aws_secretsmanager_secret.deepgram_api_key.arn] : { name = "DEEPGRAM_API_KEY", valueFrom = arn } if each.key == "gateway"],
        [for name, secret in aws_secretsmanager_secret.model_api_key : { name = name, valueFrom = secret.arn } if name == lookup(local.service_model_keys, each.key, null)],
      )

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.service[each.key].name
          "awslogs-region"        = var.region
          "awslogs-stream-prefix" = each.key
        }
      }
    },
    # Without an entry the key is left out, so the image default applies.
    { for service, command in var.service_commands : "command" => command if service == each.key },
  )])
}

resource "aws_ecs_service" "service" {
  for_each = local.services

  name            = each.key
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.service[each.key].arn
  desired_count   = var.desired_count
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.service[each.key].id]
    assign_public_ip = false
  }

  # Only the gateway is behind the load balancer.
  dynamic "load_balancer" {
    for_each = each.key == "gateway" ? [1] : []

    content {
      target_group_arn = aws_lb_target_group.gateway.arn
      container_name   = each.key
      container_port   = var.container_port
    }
  }

  # The target group must be attached to the load balancer before the service is created.
  depends_on = [aws_lb_listener.http, aws_lb_listener.https]
}
