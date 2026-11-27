# The region directory module by itself: mocked, plan only.
mock_provider "aws" {
  override_during = plan
}

override_resource {
  target          = aws_ecr_repository.this
  override_during = plan
  values = {
    repository_url = "123456789012.dkr.ecr.us-east-1.amazonaws.com/directory"
  }
}

override_resource {
  target          = aws_iam_role.execution
  override_during = plan
  values = {
    arn = "arn:aws:iam::123456789012:role/directory-execution"
  }
}

run "public_https_rate_limited_and_empty_handed" {
  command = plan

  module {
    source = "./modules/directory"
  }

  variables {
    name                     = "ignis-prod-directory"
    region                   = "us-east-1"
    vpc_id                   = "vpc-test"
    public_subnet_ids        = ["subnet-a", "subnet-b"]
    private_subnet_ids       = ["subnet-c", "subnet-d"]
    endpoints_security_group = "sg-endpoints"
    cluster_id               = "cluster-test"
    certificate_arn          = "arn:aws:acm:us-east-1:123456789012:certificate/11111111-1111-1111-1111-111111111111"
    entries                  = [{ domain = "company.example", region = "sa-east-1", api_url = "https://api.br.example.test" }]
    image_tag                = "unset"
    desired_count            = 0
    rate_limit_per_minute    = 100
    allowed_origins          = ["https://app.br.example.test", "https://app.us.example.test"]
    log_retention_days       = 30
  }

  # No database, cache or secret, and no identity of its own to reach anything with.
  assert {
    condition = (
      !can(jsondecode(aws_ecs_task_definition.this.container_definitions)[0].secrets) &&
      aws_ecs_task_definition.this.task_role_arn == null &&
      toset([for e in jsondecode(aws_ecs_task_definition.this.container_definitions)[0].environment : e.name]) == toset(["PORT", "IGNIS_DIRECTORY_FILE", "IGNIS_DIRECTORY_ENTRIES", "IGNIS_DIRECTORY_ORIGINS", "IGNIS_DIRECTORY_PROXY_HOPS", "IGNIS_DIRECTORY_RATE_LIMIT"])
    )
    error_message = "The directory gets its list, its port and its CORS, proxy and rate settings, and nothing else."
  }

  assert {
    condition = (
      contains(jsondecode(aws_ecs_task_definition.this.container_definitions)[0].environment, { name = "IGNIS_DIRECTORY_ORIGINS", value = "https://app.br.example.test,https://app.us.example.test" }) &&
      contains(jsondecode(aws_ecs_task_definition.this.container_definitions)[0].environment, { name = "IGNIS_DIRECTORY_PROXY_HOPS", value = "1" })
    )
    error_message = "The web apps' origins, and one load balancer in front."
  }

  assert {
    condition = (
      aws_lb_listener.https.protocol == "HTTPS" &&
      length(aws_lb.this.access_logs) == 0 &&
      aws_ecs_service.this.network_configuration[0].assign_public_ip == false
    )
    error_message = "HTTPS only, no access logs, no public task address."
  }

  assert {
    condition = (
      one(one(one(aws_wafv2_web_acl.this.rule).statement).rate_based_statement).aggregate_key_type == "IP" &&
      one(one(one(aws_wafv2_web_acl.this.rule).statement).rate_based_statement).limit == 100 &&
      one(one(one(one(aws_wafv2_web_acl.this.rule).action).block).custom_response).response_code == 429 &&
      one(one(aws_wafv2_web_acl.this.rule).visibility_config).sampled_requests_enabled == false
    )
    error_message = "Rate limited per address with 429, and no request samples kept."
  }

  assert {
    condition     = aws_iam_role.execution.name == "ignis-prod-directory-us-east-1-execution"
    error_message = "The role name must carry the region."
  }
}
