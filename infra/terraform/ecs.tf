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

locals {
  # The services the load balancer reaches; also those that hear and speak.
  balanced = ["gateway", "practice"]
  tts_environment = {
    IGNIS_TTS_ENGINE                = var.tts_engine
    IGNIS_TTS_VOICE_EN              = var.tts_engine == null ? null : var.tts_voice_en
    IGNIS_TTS_VOICE_PT_BR           = var.tts_engine == null ? null : var.tts_voice_pt_br
    IGNIS_TTS_VOICE_ES_419          = var.tts_engine == null ? null : var.tts_voice_es_419
    IGNIS_CARTESIA_TRAINING_OFF     = var.tts_engine == "cartesia" && var.cartesia_training_off_confirmed ? "confirmed" : null
    IGNIS_ELEVENLABS_ZERO_RETENTION = var.tts_engine == "elevenlabs" ? tostring(var.elevenlabs_zero_retention) : null
    IGNIS_ELEVENLABS_TRAINING_OFF   = var.tts_engine == "elevenlabs" && var.elevenlabs_training_off_confirmed ? "confirmed" : null
  }
  # The models each service loads.
  service_models = {
    gateway  = [var.judge_model, var.report_model]
    workers  = [var.report_model]
    practice = [var.practice_model]
  }
}

resource "aws_ecs_task_definition" "service" {
  for_each = local.services

  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu = (
    each.key == "practice" ? var.practice_task_cpu :
    each.key == "gateway" ? var.gateway_task_cpu :
    var.task_cpu
  )
  memory = (
    each.key == "practice" ? var.practice_task_memory :
    each.key == "gateway" ? var.gateway_task_memory :
    var.task_memory
  )
  execution_role_arn = aws_iam_role.execution.arn
  task_role_arn = (
    each.key == "gateway" ? aws_iam_role.gateway_task.arn :
    each.key == "workers" ? aws_iam_role.workers_task.arn :
    aws_iam_role.task.arn
  )

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([merge(
    {
      name      = each.key
      image     = "${aws_ecr_repository.core.repository_url}:${var.image_tag}"
      essential = true

      portMappings = [for p in [var.container_port] : { containerPort = p, protocol = "tcp" } if contains(local.balanced, each.key)]

      # Names from AGENTS.md 14.
      environment = concat(
        [
          { name = "IGNIS_ENV", value = var.environment },
          { name = "AWS_REGION", value = var.region },
          { name = "REDIS_URL", value = "rediss://${aws_elasticache_replication_group.this.primary_endpoint_address}:6379" },
          { name = "IGNIS_ASR_ENGINE", value = "deepgram" },
        ],
        # Voiceprints are biometric data: off, with no variable to turn them on, until the legal
        # review (D-057, D-064). No key and no review statement is set anywhere here.
        [for service in [each.key] : { name = "IGNIS_VOICEPRINTS", value = "false" } if service == "gateway"],
        [for model in [var.judge_model] : { name = "IGNIS_JUDGE_MODEL", value = model } if model != null && each.key == "gateway"],
        # The workers write reports with it; the gateway extracts glossary terms with it (F13).
        [for model in [var.report_model] : { name = "IGNIS_REPORT_MODEL", value = model } if model != null && contains(["gateway", "workers"], each.key)],
        # The gateway links to export files, the workers write and delete them and send the notice.
        [for bucket in [aws_s3_bucket.exports.bucket] : { name = "IGNIS_EXPORTS_BUCKET", value = bucket } if contains(["gateway", "workers"], each.key)],
        [for url in [var.sign_in_url] : { name = "IGNIS_SIGN_IN_URL", value = url } if url != null && contains(["gateway", "workers"], each.key)],
        [for origins in [join(",", var.sign_in_other_origins)] : { name = "IGNIS_SIGN_IN_ORIGINS", value = origins } if origins != "" && each.key == "gateway"],
        # This region's own addresses.
        [for url in [var.api_url] : { name = "IGNIS_API_URL", value = url } if url != null && contains(["gateway", "workers"], each.key)],
        [for url in [var.practice_url] : { name = "IGNIS_PRACTICE_URL", value = url } if url != null && each.key == "gateway"],
        [for from in [local.email_from] : { name = "IGNIS_EMAIL_FROM", value = from } if local.email_enabled && contains(["gateway", "workers"], each.key)],
        [for set in aws_sesv2_configuration_set.mail : { name = "IGNIS_EMAIL_CONFIGURATION_SET", value = set.configuration_set_name } if contains(["gateway", "workers"], each.key)],
        # A person's statement that the Gemini key is on the paid service (AGENTS.md 8.2).
        [for name in ["IGNIS_GOOGLE_TRAINING_OFF"] : { name = name, value = "confirmed" } if var.google_training_off_confirmed && anytrue([for model in local.service_models[each.key] : startswith(coalesce(model, "-"), "google:")])],
        [for model in [var.practice_model] : { name = "IGNIS_PRACTICE_MODEL", value = model } if model != null && each.key == "practice"],
        [for name, value in local.tts_environment : { name = name, value = value } if value != null && contains(local.balanced, each.key)],
      )

      # The gateway and the practice service call the recogniser and speech synthesis, and each
      # service its own model: each gets only its own keys.
      secrets = concat(
        [
          { name = "DATABASE_URL", valueFrom = aws_secretsmanager_secret.database_url.arn },
          { name = "SESSION_SIGNING_KEY", valueFrom = aws_secretsmanager_secret.session_signing_key.arn },
        ],
        [for arn in [aws_secretsmanager_secret.deepgram_api_key.arn] : { name = "DEEPGRAM_API_KEY", valueFrom = arn } if contains(local.balanced, each.key)],
        [for name, secret in aws_secretsmanager_secret.tts_api_key : { name = name, valueFrom = secret.arn } if contains(local.balanced, each.key)],
        [for name, secret in aws_secretsmanager_secret.model_api_key : { name = name, valueFrom = secret.arn } if contains(local.service_model_keys[each.key], name)],
        [for name, secret in aws_secretsmanager_secret.nango : { name = name, valueFrom = secret.arn } if var.integrations_enabled && each.key == "gateway"],
        [for name, secret in aws_secretsmanager_secret.workos : { name = name, valueFrom = secret.arn } if var.sso_enabled && each.key == "gateway"],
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
  # Without a practice model and a speech engine the practice service could not start.
  # Gateway caps at gateway_desired_count (1 by default; Valkey shares state when scaled >= 2).
  desired_count = (
    each.key == "practice" && (var.practice_model == null || var.tts_engine == null) ? 0 :
    each.key == "gateway" ? min(var.desired_count, var.gateway_desired_count) :
    var.desired_count
  )
  launch_type = "FARGATE"

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.service[each.key].id]
    assign_public_ip = false
  }

  # The gateway and the practice service are behind the load balancer (D-021).
  dynamic "load_balancer" {
    for_each = contains(local.balanced, each.key) ? [1] : []

    content {
      target_group_arn = each.key == "gateway" ? aws_lb_target_group.gateway.arn : aws_lb_target_group.practice.arn
      container_name   = each.key
      container_port   = var.container_port
    }
  }

  # The target group must be attached to the load balancer before the service is created.
  depends_on = [aws_lb_listener.http, aws_lb_listener.https, aws_lb_listener_rule.practice]
}
