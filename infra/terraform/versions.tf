# No backend block: state is local (M0). A shared, encrypted backend is a human decision
# to take before anyone applies this.
terraform {
  required_version = "~> 1.17"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project     = "ignis"
      Environment = "staging"
      ManagedBy   = "terraform"
    }
  }
}
