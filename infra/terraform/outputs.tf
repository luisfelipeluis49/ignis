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
