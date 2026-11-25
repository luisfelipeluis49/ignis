variable "region" {
  description = "AWS region. sa-east-1 is the provisional default (AGENTS.md 20.2)."
  type        = string
  default     = "sa-east-1"
}

variable "vpc_cidr" {
  description = "CIDR block of the staging VPC (a /16)."
  type        = string
  default     = "10.20.0.0/16"
}

variable "desired_count" {
  description = "Tasks per ECS service. 0 until an image exists."
  type        = number
  default     = 0
}

variable "image_tag" {
  description = "Tag of the backend image in the ECR repository (one image, three services)."
  type        = string
  default     = "unset"
}

variable "service_commands" {
  description = "Container command per service (gateway, workers, practice), run from the image's working directory. A missing entry keeps the image default."
  type        = map(list(string))
  default = {
    gateway  = ["bun", "--no-env-file", "--no-install", "src/gateway/main.ts"]
    workers  = ["bun", "--no-env-file", "--no-install", "src/workers/main.ts"]
    practice = ["bun", "--no-env-file", "--no-install", "src/practice/main.ts"]
  }
}

# No model is chosen (D-001), so there is no model here either: null means unset.
variable "judge_model" {
  description = "The gateway's judge model as <vendor>:<model>, vendor anthropic, google or openai (IGNIS_JUDGE_MODEL). Needed before any task runs."
  type        = string
  default     = null

  validation {
    condition     = var.judge_model != null || var.desired_count == 0
    error_message = "judge_model is not set and the gateway would have tasks: set it to <vendor>:<model> (there is no default model, D-001), or keep desired_count = 0."
  }

  validation {
    condition     = var.judge_model == null || can(regex("^(anthropic|google|openai):[A-Za-z0-9][A-Za-z0-9._-]*$", var.judge_model))
    error_message = "judge_model must be <vendor>:<model>, vendor anthropic, google or openai."
  }
}

variable "report_model" {
  description = "The workers' report model as <vendor>:<model>, vendor anthropic, google or openai (IGNIS_REPORT_MODEL). Needed before any task runs."
  type        = string
  default     = null

  validation {
    condition     = var.report_model != null || var.desired_count == 0
    error_message = "report_model is not set and the workers would have tasks: set it to <vendor>:<model> (there is no default model, D-001), or keep desired_count = 0."
  }

  validation {
    condition     = var.report_model == null || can(regex("^(anthropic|google|openai):[A-Za-z0-9][A-Za-z0-9._-]*$", var.report_model))
    error_message = "report_model must be <vendor>:<model>, vendor anthropic, google or openai."
  }
}

variable "container_port" {
  description = "Port the gateway listens on inside its container."
  type        = number
  default     = 8080
}

variable "task_cpu" {
  description = "Fargate CPU units per task."
  type        = number
  default     = 512
}

variable "task_memory" {
  description = "Fargate memory (MiB) per task."
  type        = number
  default     = 1024
}

variable "certificate_arn" {
  description = "ACM certificate for HTTPS/WSS. Empty: plain HTTP listener, reachable only from http_ingress_cidrs."
  type        = string
  default     = ""
}

variable "http_ingress_cidrs" {
  description = "Who may reach the plain HTTP listener when there is no certificate. Empty: nobody."
  type        = list(string)
  default     = []

  validation {
    condition     = !contains(var.http_ingress_cidrs, "0.0.0.0/0")
    error_message = "Plain HTTP must not be open to the internet: it would carry bearer tokens and audio unencrypted."
  }
}

variable "db_instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.medium"
}

variable "db_multi_az" {
  description = "Multi-AZ for RDS. Required from the first pilot (AGENTS.md 10.10)."
  type        = bool
  default     = false
}

variable "db_deletion_protection" {
  description = "Deletion protection for RDS."
  type        = bool
  default     = true
}

variable "cache_node_type" {
  description = "ElastiCache node type."
  type        = string
  default     = "cache.t4g.micro"
}

variable "log_retention_days" {
  description = "CloudWatch log retention."
  type        = number
  default     = 30
}

variable "export_expiry_days" {
  description = "Days after which objects in the exports bucket are deleted."
  type        = number
  default     = 7
}
