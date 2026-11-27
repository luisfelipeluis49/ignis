# The same code in another region and in prod: us-east-1, mocked, plan only. Nothing may still say
# sa-east-1. Then the region directory and what a var file must not get wrong.
mock_provider "aws" {
  override_during = plan

  mock_data "aws_availability_zones" {
    defaults = {
      names = ["us-east-1a", "us-east-1b", "us-east-1c"]
    }
  }
}

override_resource {
  target          = aws_secretsmanager_secret.database_url
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:database-test"
  }
}

override_resource {
  target          = aws_secretsmanager_secret.session_signing_key
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:signing-test"
  }
}

override_resource {
  target          = aws_secretsmanager_secret.deepgram_api_key
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:deepgram-test"
  }
}

override_resource {
  target          = aws_secretsmanager_secret.model_api_key
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:model-test"
  }
}

override_resource {
  target          = aws_s3_bucket.exports
  override_during = plan
  values = {
    bucket = "exports-test"
    arn    = "arn:aws:s3:::exports-test"
  }
}

override_resource {
  target          = aws_sesv2_configuration_set.mail
  override_during = plan
  values = {
    arn = "arn:aws:ses:us-east-1:123456789012:configuration-set/ignis-prod-mail"
  }
}

override_resource {
  target          = aws_sesv2_email_identity.sender
  override_during = plan
  values = {
    arn = "arn:aws:ses:us-east-1:123456789012:identity/mail.test"
  }
}

override_resource {
  target          = aws_ecr_repository.core
  override_during = plan
  values = {
    repository_url = "123456789012.dkr.ecr.us-east-1.amazonaws.com/core"
  }
}

override_resource {
  target          = aws_elasticache_replication_group.this
  override_during = plan
  values = {
    primary_endpoint_address = "cache.test.internal"
  }
}

override_resource {
  target          = aws_db_instance.this
  override_during = plan
  values = {
    address            = "database.test.internal"
    master_user_secret = [{ secret_arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:master-test" }]
  }
}

variables {
  environment    = "prod"
  region         = "us-east-1"
  aws_account_id = "123456789012"
}

run "prod_us_east_1" {
  command = plan

  variables {
    certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/00000000-0000-0000-0000-000000000000"
    api_url         = "https://api.us.example.test"
    sign_in_url     = "https://app.us.example.test/sign-in"
    email_domain    = "mail.us.example.test"
    desired_count   = 1
    judge_model     = "anthropic:some-model"
    report_model    = "anthropic:some-model"
  }

  assert {
    condition = alltrue([
      for service in ["gateway", "workers", "practice"] :
      contains(jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment, { name = "AWS_REGION", value = "us-east-1" }) &&
      contains(jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment, { name = "IGNIS_ENV", value = "prod" }) &&
      jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].logConfiguration.options["awslogs-region"] == "us-east-1"
    ])
    error_message = "Every service must be told the deployment's region and environment."
  }

  assert {
    condition = alltrue([
      contains(jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].environment, { name = "AWS_REGION", value = "us-east-1" }),
      contains(jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].environment, { name = "IGNIS_ENV", value = "prod" }),
    ])
    error_message = "The migration must be told the region too."
  }

  assert {
    condition = alltrue(concat(
      [for d in aws_ecs_task_definition.service : !strcontains(d.container_definitions, "sa-east-1") && !strcontains(d.container_definitions, "staging")],
      [!strcontains(aws_ecs_task_definition.migrate.container_definitions, "sa-east-1")],
      [for e in aws_vpc_endpoint.interface : startswith(e.service_name, "com.amazonaws.us-east-1.")],
      [aws_vpc_endpoint.s3.service_name == "com.amazonaws.us-east-1.s3"],
    ))
    error_message = "Nothing in a us-east-1 stack may name another region or environment."
  }

  # IAM roles are shared by all regions of an account: without the region they would collide.
  assert {
    condition = alltrue([
      for name in [
        aws_iam_role.execution.name, aws_iam_role.task.name, aws_iam_role.gateway_task.name,
        aws_iam_role.workers_task.name, aws_iam_role.migrate_execution.name,
      ] : startswith(name, "ignis-prod-us-east-1-") && length(name) <= 64
    ])
    error_message = "IAM role names must carry the environment and the region."
  }

  assert {
    condition = alltrue([
      aws_secretsmanager_secret.session_signing_key.name == "ignis-prod/SESSION_SIGNING_KEY",
      aws_secretsmanager_secret.database_url.name == "ignis-prod/DATABASE_URL",
      length(aws_lb_target_group.practice.name) <= 32,
    ])
    error_message = "Each region makes its own secrets, named by environment."
  }

  assert {
    condition = alltrue([
      aws_sesv2_email_identity.sender[0].email_identity == "mail.us.example.test",
      contains(jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment, { name = "IGNIS_API_URL", value = "https://api.us.example.test" }),
      contains(jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment, { name = "IGNIS_SIGN_IN_URL", value = "https://app.us.example.test/sign-in" }),
      !strcontains(aws_ecs_task_definition.service["gateway"].container_definitions, "IGNIS_PRACTICE_URL"),
      output.webhook_urls.workos == "https://api.us.example.test/v1/integrations/workos/webhook",
    ])
    error_message = "The region has its own mail identity and addresses."
  }

  # Backups and snapshots stay where the database is; the cache keeps none.
  assert {
    condition = (
      aws_db_instance.this.backup_retention_period == 7 &&
      aws_db_instance.this.replicate_source_db == null &&
      aws_elasticache_replication_group.this.snapshot_retention_limit == 0
    )
    error_message = "No replica and no cache snapshots."
  }

  assert {
    condition     = length(module.directory) == 0
    error_message = "The region directory is off unless asked for."
  }

  assert {
    condition     = alltrue([for d in aws_ecs_task_definition.service : !strcontains(d.container_definitions, "IGNIS_SIGN_IN_ORIGINS")])
    error_message = "No other origin may start a sign-in unless listed."
  }
}

run "other_region_sign_in_origins" {
  command = plan

  variables {
    sign_in_other_origins = ["https://app.br.example.test", "https://app.eu.example.test:8443"]
  }

  assert {
    condition = alltrue([
      contains(jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment, { name = "IGNIS_SIGN_IN_ORIGINS", value = "https://app.br.example.test,https://app.eu.example.test:8443" }),
      !strcontains(aws_ecs_task_definition.service["workers"].container_definitions, "IGNIS_SIGN_IN_ORIGINS"),
      !strcontains(aws_ecs_task_definition.service["practice"].container_definitions, "IGNIS_SIGN_IN_ORIGINS"),
    ])
    error_message = "Only the gateway is given the other origins."
  }
}

run "refuses_a_wildcard_sign_in_origin" {
  command = plan

  variables {
    sign_in_other_origins = ["https://*.example.test"]
  }

  expect_failures = [var.sign_in_other_origins]
}

run "refuses_a_plain_http_sign_in_origin" {
  command = plan

  variables {
    sign_in_other_origins = ["http://app.br.example.test"]
  }

  expect_failures = [var.sign_in_other_origins]
}

run "separate_practice_address" {
  command = plan

  variables {
    practice_url = "wss://practice.us.example.test"
  }

  assert {
    condition     = contains(jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment, { name = "IGNIS_PRACTICE_URL", value = "wss://practice.us.example.test" })
    error_message = "The gateway gets the practice address when one is set."
  }
}

run "directory_on" {
  command = plan

  variables {
    directory_enabled         = true
    directory_certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/11111111-1111-1111-1111-111111111111"
    directory_entries = [
      { domain = "company.example", region = "sa-east-1", api_url = "https://api.br.example.test" },
    ]
  }

  assert {
    condition     = length(module.directory) == 1
    error_message = "The directory must be created."
  }
}

run "refuses_a_directory_without_a_certificate" {
  command = plan

  variables {
    directory_enabled = true
  }

  expect_failures = [var.directory_enabled]
}

run "refuses_an_address_in_the_directory" {
  command = plan

  variables {
    directory_entries = [{ domain = "person@company.example", region = "us-east-1", api_url = "https://api.us.example.test" }]
  }

  expect_failures = [var.directory_entries]
}

run "refuses_a_port_in_the_api_address" {
  command = plan

  variables {
    api_url           = "https://api.us.example.test:8443"
    directory_entries = [{ domain = "company.example", region = "us-east-1", api_url = "https://api.us.example.test:443" }]
  }

  expect_failures = [var.api_url, var.directory_entries]
}

run "refuses_a_plain_http_directory_origin" {
  command = plan

  variables {
    directory_allowed_origins = ["http://app.us.example.test"]
  }

  expect_failures = [var.directory_allowed_origins]
}

run "refuses_a_domain_twice" {
  command = plan

  variables {
    directory_entries = [
      { domain = "company.example", region = "us-east-1", api_url = "https://api.us.example.test" },
      { domain = "company.example", region = "sa-east-1", api_url = "https://api.br.example.test" },
    ]
  }

  expect_failures = [var.directory_entries]
}

run "refuses_another_regions_certificate" {
  command = plan

  variables {
    certificate_arn = "arn:aws:acm:sa-east-1:123456789012:certificate/00000000-0000-0000-0000-000000000000"
  }

  expect_failures = [var.certificate_arn]
}

run "refuses_an_unknown_environment" {
  command = plan

  variables {
    environment = "production"
  }

  expect_failures = [var.environment]
}
