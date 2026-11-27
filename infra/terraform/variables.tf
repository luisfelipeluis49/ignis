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
  description = "Tasks per ECS service; the gateway never above gateway_desired_count. 0 until an image exists."
  type        = number
  default     = 0
}

# One gateway during pilots (D-048). A meeting's streams are grouped inside one gateway task
# (AGENTS.md 9.4): more than one needs routing by meeting at the load balancer first.
variable "gateway_desired_count" {
  description = "Gateway tasks once desired_count is above 0 (D-048). More than one needs routing by meeting."
  type        = number
  default     = 1

  validation {
    condition     = contains([0, 1], var.gateway_desired_count)
    error_message = "gateway_desired_count must be 0 or 1: more than one gateway needs routing by meeting (D-048)."
  }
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
  description = "The report model (workers' reports, the gateway's glossary extraction) as <vendor>:<model>, vendor anthropic, google or openai (IGNIS_REPORT_MODEL). Needed before any task runs."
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

# Practice and speech (AGENTS.md 7.11, 10.3): no model and no engine is chosen, so null means unset.
# Until both are set the practice service has no tasks, whatever desired_count says.
variable "practice_model" {
  description = "The practice service's model as <vendor>:<model>, vendor anthropic, google or openai (IGNIS_PRACTICE_MODEL)."
  type        = string
  default     = null

  validation {
    condition     = var.practice_model == null || can(regex("^(anthropic|google|openai):[A-Za-z0-9][A-Za-z0-9._-]*$", var.practice_model))
    error_message = "practice_model must be <vendor>:<model>, vendor anthropic, google or openai."
  }
}

variable "tts_engine" {
  description = "Speech synthesis engine of the gateway and the practice service: cartesia or elevenlabs (IGNIS_TTS_ENGINE)."
  type        = string
  default     = null

  validation {
    condition     = var.tts_engine == null || contains(["cartesia", "elevenlabs"], coalesce(var.tts_engine, "-"))
    error_message = "tts_engine must be cartesia or elevenlabs."
  }

  validation {
    condition     = var.tts_engine == null || (var.tts_voice_en != null && var.tts_voice_pt_br != null)
    error_message = "A speech engine needs tts_voice_en and tts_voice_pt_br."
  }

  # ElevenLabs keeps text and audio unless told otherwise (AGENTS.md 8.4).
  validation {
    condition     = var.tts_engine != "elevenlabs" || var.elevenlabs_zero_retention
    error_message = "elevenlabs needs elevenlabs_zero_retention = true (an Enterprise setting)."
  }
}

variable "tts_voice_en" {
  description = "The engine's voice id for English (IGNIS_TTS_VOICE_EN)."
  type        = string
  default     = null
}

variable "tts_voice_pt_br" {
  description = "The engine's voice id for Brazilian Portuguese (IGNIS_TTS_VOICE_PT_BR)."
  type        = string
  default     = null
}

variable "elevenlabs_zero_retention" {
  description = "Confirms that the ElevenLabs account may use zero retention (IGNIS_ELEVENLABS_ZERO_RETENTION)."
  type        = bool
  default     = false
}

variable "container_port" {
  description = "Port the gateway and the practice service listen on inside their containers."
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
  description = "Days after which objects in the exports bucket are deleted. At most the 7 days export jobs are kept (D-078)."
  type        = number
  default     = 7

  validation {
    condition     = var.export_expiry_days >= 1 && var.export_expiry_days <= 7
    error_message = "export_expiry_days must be 1 to 7: no export outlives its job (D-078)."
  }
}

# Sign-in mail (D-023): the domain is not registered yet, so the default is a placeholder, and
# while it stands there is no SES identity and sign-in answers 503.
variable "email_domain" {
  description = "Domain that sends sign-in mail through SES, from no-reply@<domain>. ignis.example is the placeholder."
  type        = string
  default     = "ignis.example"

  validation {
    condition     = can(regex("^[a-z0-9-]+([.][a-z0-9-]+)+$", var.email_domain))
    error_message = "email_domain must be a domain name in lower case."
  }

  # The gateway refuses to start with a sender and nowhere for the link to lead.
  validation {
    condition     = var.email_domain == "ignis.example" || var.sign_in_url != null
    error_message = "Sending sign-in mail needs sign_in_url."
  }
}

variable "sign_in_url" {
  description = "The web app's sign-in page, https://<host>/sign-in (IGNIS_SIGN_IN_URL): the emailed link and the allowed browser origin."
  type        = string
  default     = null

  validation {
    condition     = var.sign_in_url == null || can(regex("^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~/-]*)?$", var.sign_in_url))
    error_message = "sign_in_url must be an https address without query or fragment."
  }
}

# A task cannot start with a secret that has no value: set the values first.
variable "integrations_enabled" {
  description = "Give the gateway the Nango secrets, once both have values. Off: the integration routes answer 503."
  type        = bool
  default     = false
}

# A task cannot start with a secret that has no value: set the values first.
variable "sso_enabled" {
  description = "Give the gateway the WorkOS secrets, once all three have values. Off: there is no single sign-on or SCIM."
  type        = bool
  default     = false

  # The identity service sends the browser back to the sign-in page, over https (D-077).
  validation {
    condition     = !var.sso_enabled || var.sign_in_url != null
    error_message = "Single sign-on needs sign_in_url."
  }

  # Each sign-in is told to the person by email (D-082): without a sender nobody would know.
  validation {
    condition     = !var.sso_enabled || var.email_domain != "ignis.example"
    error_message = "Single sign-on needs email_domain, so that each sign-in can be mailed (D-082)."
  }
}
