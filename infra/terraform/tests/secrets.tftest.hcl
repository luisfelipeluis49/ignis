# Computed values are mocked at plan time here, so that the container definitions and the policy,
# which embed ARNs, can be read.
mock_provider "aws" {
  override_during = plan

  mock_data "aws_availability_zones" {
    defaults = {
      names = ["sa-east-1a", "sa-east-1b", "sa-east-1c"]
    }
  }
}

override_resource {
  target          = aws_secretsmanager_secret.database_url
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:sa-east-1:123456789012:secret:database-test"
  }
}

override_resource {
  target          = aws_secretsmanager_secret.session_signing_key
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:sa-east-1:123456789012:secret:signing-test"
  }
}

override_resource {
  target          = aws_secretsmanager_secret.deepgram_api_key
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:sa-east-1:123456789012:secret:deepgram-test"
  }
}

override_resource {
  target          = aws_secretsmanager_secret.judge_api_key
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:sa-east-1:123456789012:secret:judge-test"
  }
}

override_resource {
  target          = aws_ecr_repository.core
  override_during = plan
  values = {
    repository_url = "123456789012.dkr.ecr.sa-east-1.amazonaws.com/core"
  }
}

override_resource {
  target          = aws_elasticache_replication_group.this
  override_during = plan
  values = {
    primary_endpoint_address = "cache.test.internal"
  }
}

run "staging_recogniser" {
  command = plan

  assert {
    condition     = aws_secretsmanager_secret.deepgram_api_key.name == "ignis-staging/DEEPGRAM_API_KEY"
    error_message = "The recogniser key must have its own secret."
  }

  assert {
    condition = contains(
      jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment,
      { name = "IGNIS_ASR_ENGINE", value = "deepgram" },
    )
    error_message = "Staging must not use the fake recogniser."
  }

  assert {
    condition = contains(
      jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].secrets,
      { name = "DEEPGRAM_API_KEY", valueFrom = aws_secretsmanager_secret.deepgram_api_key.arn },
    )
    error_message = "The gateway must receive the recogniser key from Secrets Manager."
  }

  assert {
    condition = alltrue([
      for service in ["workers", "practice"] : !contains(
        [for s in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].secrets : s.name],
        "DEEPGRAM_API_KEY",
      )
    ])
    error_message = "Only the gateway receives the recogniser key."
  }

  assert {
    condition     = contains(jsondecode(aws_iam_role_policy.execution_secrets.policy).Statement[0].Resource, aws_secretsmanager_secret.deepgram_api_key.arn)
    error_message = "The execution role must be able to read the recogniser key."
  }
}

run "judge_anthropic" {
  command = plan

  variables {
    desired_count = 1
    judge_model   = "anthropic:some-model"
  }

  assert {
    condition     = toset(keys(aws_secretsmanager_secret.judge_api_key)) == toset(["ANTHROPIC_API_KEY"]) && aws_secretsmanager_secret.judge_api_key["ANTHROPIC_API_KEY"].name == "ignis-staging/ANTHROPIC_API_KEY"
    error_message = "Only the named vendor's key gets a secret."
  }

  assert {
    condition = contains(
      jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment,
      { name = "IGNIS_JUDGE_MODEL", value = "anthropic:some-model" },
    )
    error_message = "The gateway must be told the judge model."
  }

  assert {
    condition = contains(
      jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].secrets,
      { name = "ANTHROPIC_API_KEY", valueFrom = aws_secretsmanager_secret.judge_api_key["ANTHROPIC_API_KEY"].arn },
    )
    error_message = "The gateway must receive the vendor key from Secrets Manager."
  }

  assert {
    condition = alltrue([
      for service in ["workers", "practice"] : length(setintersection(
        concat(
          [for s in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].secrets : s.name],
          [for e in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment : e.name],
        ),
        ["ANTHROPIC_API_KEY", "IGNIS_JUDGE_MODEL"],
      )) == 0
    ])
    error_message = "Only the gateway receives the judge model and its key."
  }

  assert {
    condition     = contains(jsondecode(aws_iam_role_policy.execution_secrets.policy).Statement[0].Resource, aws_secretsmanager_secret.judge_api_key["ANTHROPIC_API_KEY"].arn)
    error_message = "The execution role must be able to read the vendor key."
  }
}

run "judge_google" {
  command = plan

  variables {
    desired_count = 1
    judge_model   = "google:some-model"
  }

  assert {
    condition     = toset(keys(aws_secretsmanager_secret.judge_api_key)) == toset(["GEMINI_API_KEY"]) && aws_secretsmanager_secret.judge_api_key["GEMINI_API_KEY"].name == "ignis-staging/GEMINI_API_KEY"
    error_message = "Only the named vendor's key gets a secret."
  }

  assert {
    condition = contains(
      jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment,
      { name = "IGNIS_JUDGE_MODEL", value = "google:some-model" },
    )
    error_message = "The gateway must be told the judge model."
  }

  assert {
    condition = contains(
      jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].secrets,
      { name = "GEMINI_API_KEY", valueFrom = aws_secretsmanager_secret.judge_api_key["GEMINI_API_KEY"].arn },
    )
    error_message = "The gateway must receive the vendor key from Secrets Manager."
  }

  assert {
    condition = alltrue([
      for service in ["workers", "practice"] : length(setintersection(
        concat(
          [for s in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].secrets : s.name],
          [for e in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment : e.name],
        ),
        ["GEMINI_API_KEY", "IGNIS_JUDGE_MODEL"],
      )) == 0
    ])
    error_message = "Only the gateway receives the judge model and its key."
  }

  assert {
    condition     = contains(jsondecode(aws_iam_role_policy.execution_secrets.policy).Statement[0].Resource, aws_secretsmanager_secret.judge_api_key["GEMINI_API_KEY"].arn)
    error_message = "The execution role must be able to read the vendor key."
  }
}

run "judge_openai" {
  command = plan

  variables {
    desired_count = 1
    judge_model   = "openai:some-model"
  }

  assert {
    condition     = toset(keys(aws_secretsmanager_secret.judge_api_key)) == toset(["OPENAI_API_KEY"]) && aws_secretsmanager_secret.judge_api_key["OPENAI_API_KEY"].name == "ignis-staging/OPENAI_API_KEY"
    error_message = "Only the named vendor's key gets a secret."
  }

  assert {
    condition = contains(
      jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment,
      { name = "IGNIS_JUDGE_MODEL", value = "openai:some-model" },
    )
    error_message = "The gateway must be told the judge model."
  }

  assert {
    condition = contains(
      jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].secrets,
      { name = "OPENAI_API_KEY", valueFrom = aws_secretsmanager_secret.judge_api_key["OPENAI_API_KEY"].arn },
    )
    error_message = "The gateway must receive the vendor key from Secrets Manager."
  }

  assert {
    condition = alltrue([
      for service in ["workers", "practice"] : length(setintersection(
        concat(
          [for s in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].secrets : s.name],
          [for e in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment : e.name],
        ),
        ["OPENAI_API_KEY", "IGNIS_JUDGE_MODEL"],
      )) == 0
    ])
    error_message = "Only the gateway receives the judge model and its key."
  }

  assert {
    condition     = contains(jsondecode(aws_iam_role_policy.execution_secrets.policy).Statement[0].Resource, aws_secretsmanager_secret.judge_api_key["OPENAI_API_KEY"].arn)
    error_message = "The execution role must be able to read the vendor key."
  }
}

run "no_judge_model_and_no_tasks" {
  command = plan

  assert {
    condition     = length(aws_secretsmanager_secret.judge_api_key) == 0
    error_message = "No model is named, so there is no vendor secret."
  }

  assert {
    condition = !contains(
      [for e in jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment : e.name],
      "IGNIS_JUDGE_MODEL",
    )
    error_message = "No model is chosen by default (D-001)."
  }
}

run "refuses_tasks_without_a_judge_model" {
  command = plan

  variables {
    desired_count = 1
  }

  expect_failures = [var.judge_model]
}

run "refuses_the_fake_judge" {
  command = plan

  variables {
    judge_model = "fake:script.json"
  }

  expect_failures = [var.judge_model]
}

run "refuses_an_unknown_vendor" {
  command = plan

  variables {
    judge_model = "acme:model"
  }

  expect_failures = [var.judge_model]
}
