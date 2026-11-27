variable "name" {
  type = string
}

variable "region" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "public_subnet_ids" {
  type = list(string)
}

variable "private_subnet_ids" {
  type = list(string)
}

variable "endpoints_security_group" {
  description = "Security group of the VPC interface endpoints: image pulls go through them."
  type        = string
}

variable "cluster_id" {
  type = string
}

variable "certificate_arn" {
  type = string
}

variable "entries" {
  type = list(object({
    domain  = string
    region  = string
    api_url = string
  }))
}

variable "allowed_origins" {
  type = list(string)
}

variable "image_tag" {
  type = string
}

variable "desired_count" {
  type = number
}

variable "rate_limit_per_minute" {
  type = number
}

variable "log_retention_days" {
  type = number
}

variable "container_port" {
  type    = number
  default = 8080
}

variable "health_check_path" {
  type    = string
  default = "/v1/health"
}

# Run from the image's working directory, after the entries file is written.
variable "start_command" {
  type    = string
  default = "bun --no-env-file --no-install src/main.ts"
}
