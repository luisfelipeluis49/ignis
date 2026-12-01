# Regional logging, flow logs and alarms: mocked, plan only.
mock_provider "aws" {
  override_during = plan

  mock_data "aws_availability_zones" {
    defaults = {
      names = ["sa-east-1a", "sa-east-1b", "sa-east-1c"]
    }
  }

  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }

  mock_data "aws_elb_service_account" {
    defaults = {
      arn = "arn:aws:iam::127311923021:root"
      id  = "127311923021"
    }
  }
}

override_resource {
  target          = aws_s3_bucket.logs
  override_during = plan
  values = {
    id     = "ignis-prod-logs-test"
    bucket = "ignis-prod-logs-test"
    arn    = "arn:aws:s3:::ignis-prod-logs-test"
  }
}

override_resource {
  target          = aws_cloudwatch_log_group.cloudtrail
  override_during = plan
  values = {
    name = "/aws/cloudtrail/ignis-prod"
    arn  = "arn:aws:logs:sa-east-1:123456789012:log-group:/aws/cloudtrail/ignis-prod"
  }
}

override_resource {
  target          = aws_sns_topic.alarms
  override_during = plan
  values = {
    arn = "arn:aws:sns:sa-east-1:123456789012:ignis-prod-alarms"
  }
}

run "regional_logs_trail_and_alarms" {
  command = plan

  variables {
    environment    = "prod"
    region         = "sa-east-1"
    aws_account_id = "123456789012"
    alarm_owner    = "oncall@ignis.example"
    alarm_emails   = ["oncall@ignis.example", "security@ignis.example"]
  }

  assert {
    condition     = aws_cloudtrail.this.include_global_service_events == false
    error_message = "CloudTrail must stay regional."
  }

  assert {
    condition     = coalesce(aws_cloudtrail.this.is_multi_region_trail, false) == false
    error_message = "CloudTrail must remain single-region."
  }

  assert {
    condition     = aws_cloudtrail.this.enable_log_file_validation == true && aws_cloudtrail.this.s3_key_prefix == "cloudtrail"
    error_message = "CloudTrail must validate log files under the cloudtrail prefix."
  }

  assert {
    condition     = aws_cloudwatch_log_group.cloudtrail.retention_in_days == 365
    error_message = "CloudTrail CloudWatch log group must default to 365 days."
  }

  assert {
    condition     = aws_flow_log.vpc.traffic_type == "ALL" && aws_flow_log.vpc.log_destination_type == "cloud-watch-logs" && aws_cloudwatch_log_group.vpc_flow_logs.retention_in_days == 90
    error_message = "VPC flow logs must capture all traffic into CloudWatch Logs for 90 days."
  }

  assert {
    condition     = one(aws_lb.this.access_logs[*].enabled) == true && one(aws_lb.this.access_logs[*].prefix) == "alb"
    error_message = "ALB access logs must write under alb/ in the regional logs bucket."
  }

  assert {
    condition     = strcontains(aws_s3_bucket_policy.logs.policy, "DenyInsecureTransport") && strcontains(aws_s3_bucket_policy.logs.policy, "AWSCloudTrailWrite") && strcontains(aws_s3_bucket_policy.logs.policy, "AWSLoadBalancerAccessLogsWrite")
    error_message = "Logs bucket policy must require TLS and grant write access to CloudTrail and ALB."
  }

  assert {
    condition     = aws_sns_topic.alarms.tags["Owner"] == "oncall@ignis.example" && length(aws_sns_topic_subscription.alarm_email) == 2
    error_message = "Alarms topic must name an Owner and subscribe alarm_emails."
  }

  assert {
    condition     = aws_cloudwatch_metric_alarm.alb_5xx.alarm_name == "ignis-prod-alb-5xx" && aws_cloudwatch_metric_alarm.alb_latency_high.alarm_name == "ignis-prod-alb-latency-high" && aws_cloudwatch_metric_alarm.rds_storage_low.threshold == 4294967296 && aws_cloudwatch_metric_alarm.rds_connections_high.alarm_name == "ignis-prod-rds-connections-high"
    error_message = "Operational and capacity alarms must cover ALB 5XX/latency and RDS storage/connections."
  }

  assert {
    condition     = length(aws_cloudwatch_metric_alarm.ecs_memory_high) == 3 && aws_cloudwatch_dashboard.this.dashboard_name == "ignis-prod-capacity"
    error_message = "Capacity monitoring must include ECS memory alarms for all services and a capacity dashboard."
  }

  assert {
    condition     = length(aws_cloudwatch_log_metric_filter.security) == 3 && length(aws_cloudwatch_metric_alarm.security) == 3
    error_message = "All three CloudTrail security metric filters and alarms must be defined."
  }
}

run "rejects_blank_alarm_owner" {
  command = plan

  variables {
    environment    = "staging"
    region         = "sa-east-1"
    aws_account_id = "123456789012"
    alarm_owner    = "   "
  }

  expect_failures = [var.alarm_owner]
}

run "rejects_short_audit_retention" {
  command = plan

  variables {
    environment              = "staging"
    region                   = "sa-east-1"
    aws_account_id           = "123456789012"
    audit_log_retention_days = 30
  }

  expect_failures = [var.audit_log_retention_days]
}
