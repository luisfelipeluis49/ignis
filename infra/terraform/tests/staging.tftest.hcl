# Runs against a mocked provider: no credentials, no AWS calls, plan only.
mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = {
      names = ["sa-east-1a", "sa-east-1b", "sa-east-1c"]
    }
  }
}

variables {
  environment    = "staging"
  region         = "sa-east-1"
  aws_account_id = "123456789012"
}

run "staging_defaults" {
  command = plan

  assert {
    condition     = local.name == "ignis-staging" && length(module.directory) == 0
    error_message = "Staging names, and no region directory unless asked for."
  }

  assert {
    condition     = toset(keys(aws_ecs_service.service)) == toset(["gateway", "workers", "practice"])
    error_message = "Expected the gateway, workers and practice services."
  }

  assert {
    condition = (
      aws_ecs_task_definition.service["practice"].cpu == "1024" &&
      aws_ecs_task_definition.service["practice"].memory == "2048" &&
      aws_ecs_task_definition.service["gateway"].cpu == "1024" &&
      aws_ecs_task_definition.service["gateway"].memory == "2048" &&
      aws_ecs_task_definition.service["workers"].cpu == "512" &&
      aws_ecs_task_definition.service["workers"].memory == "1024" &&
      aws_ecs_task_definition.migrate.cpu == "512" &&
      aws_ecs_task_definition.migrate.memory == "1024"
    )
    error_message = "Per-service ECS sizing must give practice and gateway 1024/2048 (D-113, D-116) while workers and migrate default to 512/1024."
  }

  assert {
    condition     = alltrue([for s in aws_ecs_service.service : s.desired_count == 0])
    error_message = "All services must have desired count 0: no image exists."
  }

  assert {
    condition     = alltrue([for s in aws_ecs_service.service : s.network_configuration[0].assign_public_ip == false])
    error_message = "Tasks must not have public IPs."
  }

  assert {
    condition = alltrue([
      for service in ["gateway", "workers", "practice"] :
      var.service_commands[service] == tolist(["bun", "--no-env-file", "--no-install", "src/${service}/main.ts"])
    ])
    error_message = "Each service must start its own entry point."
  }

  assert {
    condition     = one(aws_lb_target_group.gateway.health_check).path == "/v1/health"
    error_message = "Health check path must be /v1/health."
  }

  assert {
    condition     = aws_lb.this.idle_timeout >= 3600
    error_message = "The load balancer idle timeout must be long enough for meeting sockets."
  }

  assert {
    condition     = length(aws_vpc_security_group_ingress_rule.alb_http) == 0 && length(aws_vpc_security_group_ingress_rule.alb_https) == 0
    error_message = "Without a certificate or allowed CIDRs the load balancer must be unreachable."
  }

  assert {
    condition     = aws_db_instance.this.engine_version == "17" && aws_db_instance.this.publicly_accessible == false
    error_message = "RDS must be PostgreSQL 17 and private."
  }

  assert {
    condition     = aws_db_instance.this.manage_master_user_password == true && aws_db_instance.this.storage_encrypted == true
    error_message = "RDS must manage its password and encrypt storage."
  }

  assert {
    condition     = aws_elasticache_replication_group.this.engine == "valkey" && aws_elasticache_replication_group.this.snapshot_retention_limit == 0
    error_message = "The cache must be Valkey with no snapshots."
  }

  assert {
    condition = alltrue([
      aws_s3_bucket_public_access_block.exports.block_public_acls,
      aws_s3_bucket_public_access_block.exports.block_public_policy,
      aws_s3_bucket_public_access_block.exports.ignore_public_acls,
      aws_s3_bucket_public_access_block.exports.restrict_public_buckets,
    ])
    error_message = "The exports bucket must block all public access."
  }
}

run "with_certificate_and_commands" {
  command = plan

  variables {
    certificate_arn  = "arn:aws:acm:sa-east-1:123456789012:certificate/00000000-0000-0000-0000-000000000000"
    service_commands = { workers = ["bun", "--no-env-file", "--no-install", "src/workers/main.ts"] }
  }

  assert {
    condition     = length(aws_lb_listener.https) == 1 && aws_lb_listener.http.default_action[0].type == "redirect"
    error_message = "With a certificate, serve HTTPS and redirect HTTP."
  }
}

run "refuses_public_plain_http" {
  command = plan

  variables {
    http_ingress_cidrs = ["0.0.0.0/0"]
  }

  expect_failures = [var.http_ingress_cidrs]
}

run "refuses_underpowered_practice" {
  command = plan

  variables {
    practice_task_cpu = 512
  }

  expect_failures = [var.practice_task_cpu]
}

run "staging_without_interface_endpoints" {
  command = plan

  variables {
    vpc_interface_endpoints_enabled = false
  }

  assert {
    condition = (
      length(aws_vpc_endpoint.interface) == 0 &&
      aws_vpc_endpoint.s3.vpc_endpoint_type == "Gateway" &&
      aws_nat_gateway.this.tags["Name"] == "ignis-staging"
    )
    error_message = "Staging can omit interface endpoints while keeping the free S3 gateway endpoint and NAT gateway."
  }
}
