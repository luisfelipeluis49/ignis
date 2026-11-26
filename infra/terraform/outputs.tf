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

output "email_dkim_tokens" {
  description = "Publish each as CNAME <token>._domainkey.<domain> -> <token>.dkim.amazonses.com."
  value       = flatten([for identity in aws_sesv2_email_identity.sender : identity.dkim_signing_attributes[*].tokens])
}
