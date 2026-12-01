output "alb_dns_name" {
  value = aws_lb.this.dns_name
}

output "ecr_repository_url" {
  value = aws_ecr_repository.core.repository_url
}

output "database_address" {
  value = aws_db_instance.this.address
}

output "database_master_secret_arn" {
  description = "Secrets Manager secret that RDS manages for the master user."
  value       = one(aws_db_instance.this.master_user_secret[*].secret_arn)
}

output "cache_address" {
  value = aws_elasticache_replication_group.this.primary_endpoint_address
}

output "exports_bucket" {
  value = aws_s3_bucket.exports.bucket
}

# For `aws ecs run-task` of the migration (infra/README.md).
output "ecs_cluster_name" {
  value = aws_ecs_cluster.this.name
}

output "migrate_task_definition" {
  value = aws_ecs_task_definition.migrate.arn
}

output "private_subnet_ids" {
  value = aws_subnet.private[*].id
}

output "workers_security_group_id" {
  value = aws_security_group.service["workers"].id
}

output "database_url_secret_name" {
  description = "Secrets Manager secret name holding the backend's PostgreSQL DATABASE_URL."
  value       = aws_secretsmanager_secret.database_url.name
}

output "session_signing_key_secret_name" {
  description = "Secrets Manager secret name holding this stack's SESSION_SIGNING_KEY."
  value       = aws_secretsmanager_secret.session_signing_key.name
}

output "email_dkim_tokens" {
  description = "Publish each as CNAME <token>._domainkey.<domain> -> <token>.dkim.amazonses.com."
  value       = flatten([for identity in aws_sesv2_email_identity.sender : identity.dkim_signing_attributes[*].tokens])
}

output "aws_region" {
  value = var.region
}

output "api_url" {
  description = "Build this region's web app with VITE_API_URL set to it."
  value       = var.api_url
}

output "webhook_urls" {
  description = "To register with each vendor for this region (infra/README.md). Null without api_url."
  value = var.api_url == null ? null : {
    nango  = "${var.api_url}/v1/integrations/webhook"
    workos = "${var.api_url}/v1/integrations/workos/webhook"
  }
}

output "directory_alb_dns_name" {
  value = one(module.directory[*].alb_dns_name)
}

output "directory_ecr_repository_url" {
  value = one(module.directory[*].ecr_repository_url)
}

output "logs_bucket" {
  value = aws_s3_bucket.logs.bucket
}

output "cloudtrail_arn" {
  value = aws_cloudtrail.this.arn
}

output "vpc_flow_log_id" {
  value = aws_flow_log.vpc.id
}

output "alarms_topic_arn" {
  value = aws_sns_topic.alarms.arn
}

output "capacity_dashboard_name" {
  value = aws_cloudwatch_dashboard.this.dashboard_name
}
