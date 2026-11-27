# The region directory: GET /v1/directory?domain= answers { region, api_url }. No sign-in, no
# database, no cache, no secrets and no task role: it holds only the operator's list of company
# domains. Its own load balancer, firewall rate limit, security groups, repository and logs.
#
# The list reaches the container as IGNIS_DIRECTORY_ENTRIES (a JSON array of
# {domain, region, api_url}) and is written to a file at start. The server reads the file named by
# IGNIS_DIRECTORY_FILE and listens on PORT. It limits each client address itself too, taking the
# address the load balancer appended to X-Forwarded-For (one hop).

terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

locals {
  entries_file = "/tmp/directory.json"
}

resource "aws_ecr_repository" "this" {
  name                 = "${var.name}/server"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_cloudwatch_log_group" "this" {
  name              = "/ecs/${var.name}"
  retention_in_days = var.log_retention_days
}

# Used by ECS to pull the image and write logs; it can read no secret.
resource "aws_iam_role" "execution" {
  name = "${var.name}-${var.region}-execution"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_security_group" "alb" {
  name        = "${var.name}-alb"
  description = "Region directory load balancer"
  vpc_id      = var.vpc_id
}

# Its own group: the database and the cache admit only the backend's services.
resource "aws_security_group" "service" {
  name        = var.name
  description = "Region directory"
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "alb_https" {
  security_group_id = aws_security_group.alb.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "alb_to_service" {
  security_group_id            = aws_security_group.alb.id
  referenced_security_group_id = aws_security_group.service.id
  ip_protocol                  = "tcp"
  from_port                    = var.container_port
  to_port                      = var.container_port
}

resource "aws_vpc_security_group_ingress_rule" "service_from_alb" {
  security_group_id            = aws_security_group.service.id
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = var.container_port
  to_port                      = var.container_port
}

# Image pulls and logs only.
resource "aws_vpc_security_group_egress_rule" "service_https" {
  security_group_id = aws_security_group.service.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_ingress_rule" "endpoints" {
  security_group_id            = var.endpoints_security_group
  referenced_security_group_id = aws_security_group.service.id
  ip_protocol                  = "tcp"
  from_port                    = 443
  to_port                      = 443
}

# No access logs: they would keep client addresses next to the domains asked for.
resource "aws_lb" "this" {
  name                       = var.name
  load_balancer_type         = "application"
  subnets                    = var.public_subnet_ids
  security_groups            = [aws_security_group.alb.id]
  drop_invalid_header_fields = true
}

resource "aws_lb_target_group" "this" {
  name        = var.name
  vpc_id      = var.vpc_id
  target_type = "ip"
  protocol    = "HTTP"
  port        = var.container_port

  health_check {
    path    = var.health_check_path
    matcher = "200"
  }
}

# HTTPS only: there is no port 80.
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.this.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.certificate_arn

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.this.arn
  }
}

# The rate limit, per client address.
resource "aws_wafv2_web_acl" "this" {
  name  = var.name
  scope = "REGIONAL"

  default_action {
    allow {}
  }

  rule {
    name     = "rate-per-address"
    priority = 1

    action {
      block {
        custom_response {
          response_code = 429
        }
      }
    }

    statement {
      rate_based_statement {
        limit                 = var.rate_limit_per_minute
        evaluation_window_sec = 60
        aggregate_key_type    = "IP"
      }
    }

    # No sampled requests: they hold addresses and the domains asked for.
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${var.name}-rate"
      sampled_requests_enabled   = false
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = var.name
    sampled_requests_enabled   = false
  }
}

resource "aws_wafv2_web_acl_association" "this" {
  resource_arn = aws_lb.this.arn
  web_acl_arn  = aws_wafv2_web_acl.this.arn
}

resource "aws_ecs_task_definition" "this" {
  family                   = var.name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.execution.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name      = "directory"
    image     = "${aws_ecr_repository.this.repository_url}:${var.image_tag}"
    essential = true

    entryPoint = ["/bin/sh", "-c"]
    command    = ["printf '%s' \"$IGNIS_DIRECTORY_ENTRIES\" > ${local.entries_file} && exec ${var.start_command}"]

    portMappings = [{ containerPort = var.container_port, protocol = "tcp" }]

    environment = [
      { name = "PORT", value = tostring(var.container_port) },
      { name = "IGNIS_DIRECTORY_FILE", value = local.entries_file },
      { name = "IGNIS_DIRECTORY_ENTRIES", value = jsonencode(var.entries) },
      { name = "IGNIS_DIRECTORY_ORIGINS", value = join(",", var.allowed_origins) },
      # The load balancer, which appends the client's address (its default, "append").
      { name = "IGNIS_DIRECTORY_PROXY_HOPS", value = "1" },
      { name = "IGNIS_DIRECTORY_RATE_LIMIT", value = tostring(var.rate_limit_per_minute) },
    ]

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.this.name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "directory"
      }
    }
  }])
}

resource "aws_ecs_service" "this" {
  name            = "directory"
  cluster         = var.cluster_id
  task_definition = aws_ecs_task_definition.this.arn
  desired_count   = var.desired_count
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [aws_security_group.service.id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.this.arn
    container_name   = "directory"
    container_port   = var.container_port
  }

  depends_on = [aws_lb_listener.https]
}
