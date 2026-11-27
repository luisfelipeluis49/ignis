# One state per environment and region: the backend is partial, its bucket, key and region come
# from envs/<environment>-<region>.s3.tfbackend (infra/README.md). Checks init with -backend=false.
terraform {
  required_version = "~> 1.17"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  backend "s3" {}
}

provider "aws" {
  region = var.region

  # Staging and production are separate accounts: refuse to run against any other one.
  allowed_account_ids = [var.aws_account_id]

  default_tags {
    tags = {
      Project     = "ignis"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}
