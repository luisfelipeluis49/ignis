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
  target          = aws_secretsmanager_secret.tts_api_key
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:sa-east-1:123456789012:secret:tts-test"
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
  target          = aws_secretsmanager_secret.model_api_key
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:sa-east-1:123456789012:secret:judge-test"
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
    arn = "arn:aws:ses:sa-east-1:123456789012:configuration-set/ignis-staging-mail"
  }
}

override_resource {
  target          = aws_sesv2_email_identity.sender
  override_during = plan
  values = {
    arn = "arn:aws:ses:sa-east-1:123456789012:identity/mail.test"
  }
}

override_resource {
  target          = aws_secretsmanager_secret.nango
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:sa-east-1:123456789012:secret:nango-test"
  }
}

override_resource {
  target          = aws_secretsmanager_secret.workos
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:sa-east-1:123456789012:secret:workos-test"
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

override_resource {
  target          = aws_db_instance.this
  override_during = plan
  values = {
    address            = "database.test.internal"
    master_user_secret = [{ secret_arn = "arn:aws:secretsmanager:sa-east-1:123456789012:secret:master-test" }]
  }
}

variables {
  environment    = "staging"
  region         = "sa-east-1"
  aws_account_id = "123456789012"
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
      jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment,
      { name = "IGNIS_VOICEPRINTS", value = "false" },
    )
    error_message = "Voiceprints must be off."
  }

  assert {
    condition = alltrue([
      for service in ["gateway", "workers"] :
      !strcontains(aws_ecs_task_definition.service[service].container_definitions, "IGNIS_VOICEPRINT_KEY") &&
      !strcontains(aws_ecs_task_definition.service[service].container_definitions, "LEGAL_REVIEW")
    ])
    error_message = "No voiceprint key and no review statement may be set."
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
      for service in ["workers"] : !contains(
        [for s in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].secrets : s.name],
        "DEEPGRAM_API_KEY",
      )
    ])
    error_message = "The workers must not receive the recogniser key."
  }

  assert {
    condition     = contains(jsondecode(aws_iam_role_policy.execution_secrets.policy).Statement[0].Resource, aws_secretsmanager_secret.deepgram_api_key.arn)
    error_message = "The execution role must be able to read the recogniser key."
  }
}

run "judge_anthropic" {
  command = plan

  variables {
    google_training_off_confirmed = true
    desired_count                 = 1
    judge_model                   = "anthropic:some-model"
    report_model                  = "google:report-model"
  }

  assert {
    condition = contains(
      jsondecode(aws_ecs_task_definition.service["workers"].container_definitions)[0].environment,
      { name = "IGNIS_REPORT_MODEL", value = "google:report-model" },
      ) && contains(
      jsondecode(aws_ecs_task_definition.service["workers"].container_definitions)[0].secrets,
      { name = "GEMINI_API_KEY", valueFrom = aws_secretsmanager_secret.model_api_key["GEMINI_API_KEY"].arn },
    )
    error_message = "The workers must receive the report model and its vendor key."
  }

  assert {
    condition = contains(
      [for x in jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].secrets : x.name],
      "GEMINI_API_KEY",
      ) && contains(
      [for e in jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment : e.name],
      "IGNIS_REPORT_MODEL",
    )
    error_message = "The gateway extracts glossary terms: it needs the report model and its vendor key."
  }

  assert {
    condition     = toset(keys(aws_secretsmanager_secret.model_api_key)) == toset(["ANTHROPIC_API_KEY", "GEMINI_API_KEY"]) && aws_secretsmanager_secret.model_api_key["ANTHROPIC_API_KEY"].name == "ignis-staging/ANTHROPIC_API_KEY"
    error_message = "Only the named vendors' keys get secrets."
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
      { name = "ANTHROPIC_API_KEY", valueFrom = aws_secretsmanager_secret.model_api_key["ANTHROPIC_API_KEY"].arn },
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
    condition     = contains(jsondecode(aws_iam_role_policy.execution_secrets.policy).Statement[0].Resource, aws_secretsmanager_secret.model_api_key["ANTHROPIC_API_KEY"].arn)
    error_message = "The execution role must be able to read the vendor key."
  }
}

run "judge_google" {
  command = plan

  variables {
    google_training_off_confirmed = true
    desired_count                 = 1
    judge_model                   = "google:some-model"
    report_model                  = "openai:report-model"
  }

  assert {
    condition = contains(
      jsondecode(aws_ecs_task_definition.service["workers"].container_definitions)[0].environment,
      { name = "IGNIS_REPORT_MODEL", value = "openai:report-model" },
      ) && contains(
      jsondecode(aws_ecs_task_definition.service["workers"].container_definitions)[0].secrets,
      { name = "OPENAI_API_KEY", valueFrom = aws_secretsmanager_secret.model_api_key["OPENAI_API_KEY"].arn },
    )
    error_message = "The workers must receive the report model and its vendor key."
  }

  assert {
    condition = contains(
      [for x in jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].secrets : x.name],
      "OPENAI_API_KEY",
      ) && contains(
      [for e in jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment : e.name],
      "IGNIS_REPORT_MODEL",
    )
    error_message = "The gateway extracts glossary terms: it needs the report model and its vendor key."
  }

  assert {
    condition     = toset(keys(aws_secretsmanager_secret.model_api_key)) == toset(["GEMINI_API_KEY", "OPENAI_API_KEY"]) && aws_secretsmanager_secret.model_api_key["GEMINI_API_KEY"].name == "ignis-staging/GEMINI_API_KEY"
    error_message = "Only the named vendors' keys get secrets."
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
      { name = "GEMINI_API_KEY", valueFrom = aws_secretsmanager_secret.model_api_key["GEMINI_API_KEY"].arn },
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
    condition     = contains(jsondecode(aws_iam_role_policy.execution_secrets.policy).Statement[0].Resource, aws_secretsmanager_secret.model_api_key["GEMINI_API_KEY"].arn)
    error_message = "The execution role must be able to read the vendor key."
  }
}

run "judge_openai" {
  command = plan

  variables {
    desired_count = 1
    judge_model   = "openai:some-model"
    report_model  = "anthropic:report-model"
  }

  assert {
    condition = contains(
      jsondecode(aws_ecs_task_definition.service["workers"].container_definitions)[0].environment,
      { name = "IGNIS_REPORT_MODEL", value = "anthropic:report-model" },
      ) && contains(
      jsondecode(aws_ecs_task_definition.service["workers"].container_definitions)[0].secrets,
      { name = "ANTHROPIC_API_KEY", valueFrom = aws_secretsmanager_secret.model_api_key["ANTHROPIC_API_KEY"].arn },
    )
    error_message = "The workers must receive the report model and its vendor key."
  }

  assert {
    condition = contains(
      [for x in jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].secrets : x.name],
      "ANTHROPIC_API_KEY",
      ) && contains(
      [for e in jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment : e.name],
      "IGNIS_REPORT_MODEL",
    )
    error_message = "The gateway extracts glossary terms: it needs the report model and its vendor key."
  }

  assert {
    condition     = toset(keys(aws_secretsmanager_secret.model_api_key)) == toset(["OPENAI_API_KEY", "ANTHROPIC_API_KEY"]) && aws_secretsmanager_secret.model_api_key["OPENAI_API_KEY"].name == "ignis-staging/OPENAI_API_KEY"
    error_message = "Only the named vendors' keys get secrets."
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
      { name = "OPENAI_API_KEY", valueFrom = aws_secretsmanager_secret.model_api_key["OPENAI_API_KEY"].arn },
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
    condition     = contains(jsondecode(aws_iam_role_policy.execution_secrets.policy).Statement[0].Resource, aws_secretsmanager_secret.model_api_key["OPENAI_API_KEY"].arn)
    error_message = "The execution role must be able to read the vendor key."
  }
}

run "no_models_and_no_tasks" {
  command = plan

  assert {
    condition     = length(aws_secretsmanager_secret.model_api_key) == 0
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
    report_model  = "openai:report-model"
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

run "one_vendor_for_both_models" {
  command = plan

  variables {
    desired_count = 1
    judge_model   = "anthropic:some-model"
    report_model  = "anthropic:report-model"
  }

  assert {
    condition     = toset(keys(aws_secretsmanager_secret.model_api_key)) == toset(["ANTHROPIC_API_KEY"])
    error_message = "One vendor has one secret."
  }

  assert {
    condition = alltrue([
      for service in ["gateway", "workers"] : contains(
        [for x in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].secrets : x.name],
        "ANTHROPIC_API_KEY",
      )
    ])
    error_message = "Both services must receive the shared key."
  }
}

run "refuses_tasks_without_a_report_model" {
  command = plan

  variables {
    desired_count = 1
    judge_model   = "openai:some-model"
  }

  expect_failures = [var.report_model]
}

run "refuses_the_fake_report_model" {
  command = plan

  variables {
    report_model = "fake:script.json"
  }

  expect_failures = [var.report_model]
}

run "migration_task" {
  command = plan

  assert {
    condition     = jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].command == ["bun", "--no-env-file", "--no-install", "src/storage/migrate.ts", "--app-login"]
    error_message = "The migration task must run the migrations and make the backend's login."
  }

  assert {
    condition = toset([for x in jsondecode(aws_ecs_task_definition.migrate.container_definitions)[0].secrets : "${x.name}=${x.valueFrom}"]) == toset([
      "PGUSER=arn:aws:secretsmanager:sa-east-1:123456789012:secret:master-test:username::",
      "PGPASSWORD=arn:aws:secretsmanager:sa-east-1:123456789012:secret:master-test:password::",
      "APP_DATABASE_URL=${aws_secretsmanager_secret.database_url.arn}",
    ])
    error_message = "The migration takes the owner's credentials from the secret RDS manages."
  }

  assert {
    condition     = !contains(jsondecode(aws_iam_role_policy.execution_secrets.policy).Statement[0].Resource, "arn:aws:secretsmanager:sa-east-1:123456789012:secret:master-test")
    error_message = "The services must not be able to read the owner's secret."
  }
}

run "practice_without_choices" {
  command = plan

  variables {
    desired_count = 1
    judge_model   = "openai:some-model"
    report_model  = "openai:report-model"
  }

  assert {
    condition     = aws_ecs_service.service["practice"].desired_count == 0 && aws_ecs_service.service["gateway"].desired_count == 1
    error_message = "Practice has no tasks until its model and a speech engine are named."
  }

  assert {
    condition = alltrue([
      for service in ["gateway", "workers", "practice"] : length(setintersection(
        [for e in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment : e.name],
        ["IGNIS_TTS_ENGINE", "IGNIS_PRACTICE_MODEL"],
      )) == 0
    ])
    error_message = "No speech engine or practice model is chosen by default."
  }
}

run "practice_with_choices" {
  command = plan

  variables {
    google_training_off_confirmed   = true
    cartesia_training_off_confirmed = true
    desired_count                   = 1
    judge_model                     = "openai:some-model"
    report_model                    = "openai:report-model"
    practice_model                  = "google:practice-model"
    tts_engine                      = "cartesia"
    tts_voice_en                    = "voice-en"
    tts_voice_pt_br                 = "voice-pt"
    tts_voice_es_419                = "voice-es"
  }

  assert {
    condition     = aws_ecs_service.service["practice"].desired_count == 1 && one(aws_ecs_service.service["practice"].load_balancer).container_name == "practice"
    error_message = "Practice runs behind the load balancer."
  }

  assert {
    condition = toset([for x in jsondecode(aws_ecs_task_definition.service["practice"].container_definitions)[0].secrets : x.name]) == toset(
      ["DATABASE_URL", "SESSION_SIGNING_KEY", "DEEPGRAM_API_KEY", "GEMINI_API_KEY", "CARTESIA_API_KEY"],
    )
    error_message = "Practice receives the keys of what it calls, and no other."
  }

  assert {
    condition = alltrue([
      for wanted in [
        { name = "IGNIS_PRACTICE_MODEL", value = "google:practice-model" },
        { name = "IGNIS_TTS_ENGINE", value = "cartesia" },
        { name = "IGNIS_CARTESIA_TRAINING_OFF", value = "confirmed" },
        { name = "IGNIS_TTS_VOICE_EN", value = "voice-en" },
        { name = "IGNIS_TTS_VOICE_PT_BR", value = "voice-pt" },
        { name = "IGNIS_TTS_VOICE_ES_419", value = "voice-es" },
      ] : contains(jsondecode(aws_ecs_task_definition.service["practice"].container_definitions)[0].environment, wanted)
      ]) && contains(
      jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment,
      { name = "IGNIS_TTS_VOICE_ES_419", value = "voice-es" },
      ) && !contains(
      jsondecode(aws_ecs_task_definition.service["workers"].container_definitions)[0].environment,
      { name = "IGNIS_TTS_VOICE_ES_419", value = "voice-es" },
    )
    error_message = "Gateway and practice must receive their model, engine and all configured voices (and workers must not)."
  }

  assert {
    condition     = one(one(aws_lb_listener_rule.practice.condition).path_pattern).values == toset(["/v1/practice/*"])
    error_message = "Practice streams are routed by path."
  }
}

run "refuses_the_fake_speech_engine" {
  command = plan

  variables {
    tts_engine      = "fake"
    tts_voice_en    = "a"
    tts_voice_pt_br = "b"
  }

  expect_failures = [var.tts_engine]
}

run "refuses_an_engine_without_voices" {
  command = plan

  variables {
    tts_engine = "cartesia"
  }

  expect_failures = [var.tts_engine]
}

run "m6_defaults" {
  command = plan

  assert {
    condition     = length(aws_sesv2_email_identity.sender) == 0 && length(aws_iam_role_policy.gateway_email) == 0 && length(aws_sesv2_configuration_set.mail) == 0
    error_message = "No mail identity or permission while the domain is the placeholder."
  }

  assert {
    condition = alltrue([
      for service in ["gateway", "workers", "practice"] : length(setintersection(
        concat(
          [for x in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].secrets : x.name],
          [for e in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment : e.name],
        ),
        ["IGNIS_EMAIL_FROM", "IGNIS_EMAIL_CONFIGURATION_SET", "IGNIS_SIGN_IN_URL", "NANGO_SECRET_KEY", "NANGO_WEBHOOK_SIGNING_KEY"],
      )) == 0
    ])
    error_message = "Sign-in mail and integrations are off by default."
  }

  assert {
    condition     = toset([for s in aws_secretsmanager_secret.nango : s.name]) == toset(["ignis-staging/NANGO_SECRET_KEY", "ignis-staging/NANGO_WEBHOOK_SIGNING_KEY"])
    error_message = "The Nango secrets are made, empty."
  }
}

run "m6_sign_in_and_integrations" {
  command = plan

  variables {
    email_domain         = "mail.test"
    sign_in_url          = "https://app.test/sign-in"
    integrations_enabled = true
  }

  assert {
    condition = alltrue([
      for wanted in [
        { name = "IGNIS_EMAIL_FROM", value = "no-reply@mail.test" },
        { name = "IGNIS_SIGN_IN_URL", value = "https://app.test/sign-in" },
      ] : contains(jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].environment, wanted)
    ])
    error_message = "The gateway must be told the sender and the sign-in page."
  }

  assert {
    condition     = jsondecode(aws_iam_role_policy.workers_email[0].policy).Statement[0].Action == "ses:SendEmail" && jsondecode(aws_iam_role_policy.workers_email[0].policy).Statement[0].Condition.StringEquals["ses:FromAddress"] == "no-reply@mail.test"
    error_message = "The workers may only send, and only from the one address."
  }

  assert {
    condition     = contains(jsondecode(aws_ecs_task_definition.service["workers"].container_definitions)[0].environment, { name = "IGNIS_EMAIL_FROM", value = "no-reply@mail.test" })
    error_message = "The workers must be told the sender of the export notice."
  }

  assert {
    condition     = jsondecode(aws_iam_role_policy.gateway_email[0].policy).Statement[0].Action == "ses:SendEmail" && jsondecode(aws_iam_role_policy.gateway_email[0].policy).Statement[0].Condition.StringEquals["ses:FromAddress"] == "no-reply@mail.test"
    error_message = "The gateway may only send, and only from the one address."
  }

  assert {
    condition = length(setintersection(
      [for x in jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].secrets : x.name],
      ["NANGO_SECRET_KEY", "NANGO_WEBHOOK_SIGNING_KEY"],
    )) == 2
    error_message = "The gateway receives the Nango secrets."
  }

  assert {
    condition = alltrue([
      for service in ["workers", "practice"] : !contains(
        [for x in jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].secrets : x.name],
        "NANGO_SECRET_KEY",
      )
    ])
    error_message = "Only the gateway calls the integration service."
  }
}

run "mail_only_over_tls" {
  command = plan

  variables {
    email_domain = "mail.test"
    sign_in_url  = "https://app.test/sign-in"
  }

  assert {
    condition     = one(aws_sesv2_configuration_set.mail[0].delivery_options).tls_policy == "REQUIRE"
    error_message = "SES must drop a message rather than send it unencrypted."
  }

  assert {
    condition     = aws_sesv2_email_identity.sender[0].configuration_set_name == "ignis-staging-mail" && aws_sesv2_configuration_set.mail[0].configuration_set_name == "ignis-staging-mail"
    error_message = "A send that names no set must still require TLS."
  }

  assert {
    condition = alltrue([
      for service in ["gateway", "workers"] : contains(
        jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment,
        { name = "IGNIS_EMAIL_CONFIGURATION_SET", value = "ignis-staging-mail" },
      )
    ])
    error_message = "Whoever sends mail must name the set."
  }

  assert {
    condition = alltrue([
      for policy in [aws_iam_role_policy.gateway_email[0].policy, aws_iam_role_policy.workers_email[0].policy] :
      toset(jsondecode(policy).Statement[0].Resource) == toset([
        "arn:aws:ses:sa-east-1:123456789012:identity/mail.test",
        "arn:aws:ses:sa-east-1:123456789012:configuration-set/ignis-staging-mail",
      ])
    ])
    error_message = "Sending is allowed with this identity and this set, and no other."
  }
}

run "refuses_cartesia_without_training_off" {
  command = plan

  variables {
    tts_engine      = "cartesia"
    tts_voice_en    = "voice-en"
    tts_voice_pt_br = "voice-pt"
  }

  expect_failures = [var.tts_engine]
}

run "the_cartesia_statement_reaches_who_speaks" {
  command = plan

  variables {
    tts_engine                      = "cartesia"
    tts_voice_en                    = "voice-en"
    tts_voice_pt_br                 = "voice-pt"
    cartesia_training_off_confirmed = true
  }

  assert {
    condition = [
      for service in ["gateway", "practice", "workers"] : contains(
        jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment,
        { name = "IGNIS_CARTESIA_TRAINING_OFF", value = "confirmed" },
      )
    ] == [true, true, false]
    error_message = "Only whoever speaks through Cartesia receives the statement."
  }
}

run "refuses_elevenlabs_without_training_off" {
  command = plan

  variables {
    tts_engine                = "elevenlabs"
    tts_voice_en              = "voice-en"
    tts_voice_pt_br           = "voice-pt"
    elevenlabs_zero_retention = true
  }

  expect_failures = [var.tts_engine]
}

run "refuses_google_models_without_the_paid_service" {
  command = plan

  variables {
    judge_model    = "google:some-model"
    report_model   = "google:report-model"
    practice_model = "google:practice-model"
  }

  expect_failures = [var.judge_model, var.report_model, var.practice_model]
}

run "training_off_statements_reach_the_services" {
  command = plan

  variables {
    judge_model                       = "openai:some-model"
    practice_model                    = "google:practice-model"
    tts_engine                        = "elevenlabs"
    tts_voice_en                      = "voice-en"
    tts_voice_pt_br                   = "voice-pt"
    elevenlabs_zero_retention         = true
    elevenlabs_training_off_confirmed = true
    google_training_off_confirmed     = true
  }

  assert {
    condition = alltrue([
      for service in ["gateway", "practice"] : contains(
        jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment,
        { name = "IGNIS_ELEVENLABS_TRAINING_OFF", value = "confirmed" },
      )
    ])
    error_message = "Whoever speaks through ElevenLabs must receive the statement."
  }

  assert {
    condition = [
      for service in ["gateway", "practice", "workers"] : contains(
        jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment,
        { name = "IGNIS_GOOGLE_TRAINING_OFF", value = "confirmed" },
      )
    ] == [false, true, false]
    error_message = "Only the service with a google model receives the statement."
  }
}

run "refuses_mail_without_a_sign_in_page" {
  command = plan

  variables {
    email_domain = "mail.test"
  }

  expect_failures = [var.email_domain]
}

run "one_gateway_whatever_the_others" {
  command = plan

  variables {
    desired_count = 2
    judge_model   = "openai:some-model"
    report_model  = "anthropic:report-model"
  }

  assert {
    condition     = aws_ecs_service.service["gateway"].desired_count == 1
    error_message = "The gateway must have one task (D-048)."
  }

  assert {
    condition     = aws_ecs_service.service["workers"].desired_count == 2
    error_message = "The workers must follow desired_count."
  }
}

run "allows_multiple_gateways" {
  command = plan

  variables {
    desired_count         = 2
    gateway_desired_count = 2
    judge_model           = "openai:some-model"
    report_model          = "anthropic:report-model"
  }

  assert {
    condition     = aws_ecs_service.service["gateway"].desired_count == 2
    error_message = "The gateway must scale when gateway_desired_count is raised (#91)."
  }
}

run "refuses_negative_gateways" {
  command = plan

  variables {
    gateway_desired_count = -1
  }

  expect_failures = [var.gateway_desired_count]
}

run "m8_exports" {
  command = plan

  assert {
    condition     = one(aws_s3_bucket_lifecycle_configuration.exports.rule).status == "Enabled" && one(one(aws_s3_bucket_lifecycle_configuration.exports.rule).expiration).days == 7
    error_message = "Export files must expire after the 7 days their jobs are kept."
  }

  assert {
    condition     = one(one(aws_s3_bucket_server_side_encryption_configuration.exports.rule).apply_server_side_encryption_by_default).sse_algorithm == "AES256"
    error_message = "The exports bucket must be encrypted."
  }

  assert {
    condition     = jsondecode(aws_iam_role_policy.gateway_exports.policy).Statement[0].Action == "s3:GetObject" && jsondecode(aws_iam_role_policy.gateway_exports.policy).Statement[0].Resource == "arn:aws:s3:::exports-test/exports/*"
    error_message = "The gateway may only read exports."
  }

  assert {
    condition     = toset(jsondecode(aws_iam_role_policy.workers_exports.policy).Statement[0].Action) == toset(["s3:PutObject", "s3:DeleteObject"]) && jsondecode(aws_iam_role_policy.workers_exports.policy).Statement[0].Resource == "arn:aws:s3:::exports-test/exports/*"
    error_message = "The workers may only write and delete exports."
  }

  assert {
    condition = alltrue([
      for service in ["gateway", "workers"] : contains(
        jsondecode(aws_ecs_task_definition.service[service].container_definitions)[0].environment,
        { name = "IGNIS_EXPORTS_BUCKET", value = "exports-test" },
      )
    ])
    error_message = "The gateway and the workers must be told the exports bucket."
  }

  assert {
    condition     = toset([for s in aws_secretsmanager_secret.workos : s.name]) == toset(["ignis-staging/WORKOS_API_KEY", "ignis-staging/WORKOS_CLIENT_ID", "ignis-staging/WORKOS_WEBHOOK_SECRET"])
    error_message = "The WorkOS secrets are made, empty."
  }

  assert {
    condition = alltrue([
      for service in ["gateway", "workers", "practice"] : !strcontains(aws_ecs_task_definition.service[service].container_definitions, "WORKOS")
    ])
    error_message = "Single sign-on is off by default."
  }
}

run "m8_sso" {
  command = plan

  variables {
    sso_enabled  = true
    sign_in_url  = "https://app.test/sign-in"
    email_domain = "mail.test"
  }

  assert {
    condition = length(setintersection(
      [for x in jsondecode(aws_ecs_task_definition.service["gateway"].container_definitions)[0].secrets : x.name],
      ["WORKOS_API_KEY", "WORKOS_CLIENT_ID", "WORKOS_WEBHOOK_SECRET"],
    )) == 3
    error_message = "The gateway receives the WorkOS secrets."
  }

  assert {
    condition = alltrue([
      for service in ["workers", "practice"] : !strcontains(aws_ecs_task_definition.service[service].container_definitions, "WORKOS")
    ])
    error_message = "Only the gateway calls the identity service."
  }

  assert {
    condition     = contains(jsondecode(aws_iam_role_policy.execution_secrets.policy).Statement[0].Resource, "arn:aws:secretsmanager:sa-east-1:123456789012:secret:workos-test")
    error_message = "The execution role must be able to read the WorkOS secrets."
  }
}

run "refuses_sso_without_a_sign_in_page" {
  command = plan

  variables {
    sso_enabled = true
  }

  expect_failures = [var.sso_enabled]
}

run "refuses_exports_kept_longer_than_their_jobs" {
  command = plan

  variables {
    export_expiry_days = 8
  }

  expect_failures = [var.export_expiry_days]
}

run "refuses_sso_without_a_mail_sender" {
  command = plan

  variables {
    sso_enabled = true
    sign_in_url = "https://app.test/sign-in"
  }

  expect_failures = [var.sso_enabled]
}
