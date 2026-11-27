# The region directory (D-095): a public service with the operator's list of company domains and
# their regions. Off by default; enable it in one stack per environment (infra/README.md).
module "directory" {
  source = "./modules/directory"
  count  = var.directory_enabled ? 1 : 0

  name                     = "${local.name}-directory"
  region                   = var.region
  vpc_id                   = aws_vpc.this.id
  public_subnet_ids        = aws_subnet.public[*].id
  private_subnet_ids       = aws_subnet.private[*].id
  endpoints_security_group = aws_security_group.endpoints.id
  cluster_id               = aws_ecs_cluster.this.id
  certificate_arn          = var.directory_certificate_arn
  entries                  = var.directory_entries
  allowed_origins          = var.directory_allowed_origins
  image_tag                = var.directory_image_tag
  desired_count            = var.directory_desired_count
  rate_limit_per_minute    = var.directory_rate_limit
  log_retention_days       = var.log_retention_days
}
