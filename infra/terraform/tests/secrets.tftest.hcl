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
