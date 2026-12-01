# One stack is one environment in one region, with its own state (infra/README.md). None of the
# three has a default: each var file names them.
variable "region" {
  description = "AWS region of this stack. Its stored data stays there (D-093). Passed to the services as AWS_REGION."
  type        = string

  validation {
    condition     = can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]$", var.region))
    error_message = "region must be an AWS region name, for example us-east-1."
  }
}

variable "environment" {
  description = "staging or prod (IGNIS_ENV). Each lives in its own AWS account."
  type        = string

  validation {
    condition     = contains(["staging", "prod"], var.environment)
    error_message = "environment must be staging or prod."
  }
}

variable "aws_account_id" {
  description = "The one AWS account this stack may be applied to."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "aws_account_id must be 12 digits."
  }
}

variable "vpc_cidr" {
  description = "CIDR block of the VPC (a /16)."
  type        = string
  default     = "10.20.0.0/16"
}

variable "vpc_interface_endpoints_enabled" {
  description = "Create VPC interface endpoints for ECR and Secrets Manager (saves NAT transfer in prod; set false in staging to avoid fixed endpoint-hour cost)."
  type        = bool
  default     = true
}

variable "desired_count" {
  description = "Tasks per ECS service; the gateway never above gateway_desired_count. 0 until an image exists."
  type        = number
  default     = 0
}

# One gateway by default during pilots; Valkey coordinates sessions, meeting grouping and room
# state across tasks so gateway_desired_count can scale to 2 or more (#91).
variable "gateway_desired_count" {
  description = "Gateway tasks once desired_count is above 0; Valkey coordinates sessions and grouping across tasks (#91)."
  type        = number
  default     = 1

  validation {
    condition     = var.gateway_desired_count >= 0 && floor(var.gateway_desired_count) == var.gateway_desired_count
    error_message = "gateway_desired_count must be a non-negative integer."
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

  validation {
    condition     = !startswith(coalesce(var.judge_model, "-"), "google:") || var.google_training_off_confirmed
    error_message = "A google model needs google_training_off_confirmed = true (the paid service)."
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

  validation {
    condition     = !startswith(coalesce(var.report_model, "-"), "google:") || var.google_training_off_confirmed
    error_message = "A google model needs google_training_off_confirmed = true (the paid service)."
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

  validation {
    condition     = !startswith(coalesce(var.practice_model, "-"), "google:") || var.google_training_off_confirmed
    error_message = "A google model needs google_training_off_confirmed = true (the paid service)."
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

  # Cartesia does not say whether it trains on what it is sent (AGENTS.md 8.2).
  validation {
    condition     = var.tts_engine != "cartesia" || var.cartesia_training_off_confirmed
    error_message = "cartesia needs cartesia_training_off_confirmed = true."
  }

  # ElevenLabs keeps text and audio unless told otherwise (AGENTS.md 8.4).
  validation {
    condition     = var.tts_engine != "elevenlabs" || var.elevenlabs_zero_retention
    error_message = "elevenlabs needs elevenlabs_zero_retention = true (an Enterprise setting)."
  }

  # It trains on what it is sent unless the account says otherwise (AGENTS.md 8.2).
  validation {
    condition     = var.tts_engine != "elevenlabs" || var.elevenlabs_training_off_confirmed
    error_message = "elevenlabs needs elevenlabs_training_off_confirmed = true."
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

variable "tts_voice_es_419" {
  description = "The engine's voice id for Latin American Spanish (IGNIS_TTS_VOICE_ES_419)."
  type        = string
  default     = null
}

variable "cartesia_training_off_confirmed" {
  description = "A person has confirmed that training is off for the Cartesia account (IGNIS_CARTESIA_TRAINING_OFF)."
  type        = bool
  default     = false
}

variable "elevenlabs_zero_retention" {
  description = "Confirms that the ElevenLabs account may use zero retention (IGNIS_ELEVENLABS_ZERO_RETENTION)."
  type        = bool
  default     = false
}

variable "elevenlabs_training_off_confirmed" {
  description = "A person has confirmed that training is off for the ElevenLabs account (IGNIS_ELEVENLABS_TRAINING_OFF)."
  type        = bool
  default     = false
}

variable "google_training_off_confirmed" {
  description = "A person has confirmed that the Gemini key is on the paid service, which is not used for training (IGNIS_GOOGLE_TRAINING_OFF)."
  type        = bool
  default     = false
}

variable "container_port" {
  description = "Port the gateway and the practice service listen on inside their containers."
  type        = number
  default     = 8080
}

variable "task_cpu" {
  description = "Default Fargate CPU units for workers and migration tasks."
  type        = number
  default     = 512

  validation {
    condition     = contains([256, 512, 1024, 2048, 4096], var.task_cpu)
    error_message = "task_cpu must be a valid Fargate CPU size (256, 512, 1024, 2048, or 4096)."
  }
}

variable "task_memory" {
  description = "Default Fargate memory (MiB) for workers and migration tasks."
  type        = number
  default     = 1024

  validation {
    condition     = var.task_memory >= 512
    error_message = "task_memory must be at least 512 MiB."
  }
}

variable "gateway_task_cpu" {
  description = "Fargate CPU units for gateway tasks (D-116: 1024 fits 100-150 concurrent streams)."
  type        = number
  default     = 1024

  validation {
    condition     = contains([512, 1024, 2048, 4096], var.gateway_task_cpu)
    error_message = "gateway_task_cpu must be a valid Fargate CPU size (512, 1024, 2048, or 4096)."
  }
}

variable "gateway_task_memory" {
  description = "Fargate memory (MiB) for gateway tasks (D-116)."
  type        = number
  default     = 2048

  validation {
    condition     = var.gateway_task_memory >= 1024
    error_message = "gateway_task_memory must be at least 1024 MiB."
  }
}

variable "practice_task_cpu" {
  description = "Fargate CPU units for practice tasks (D-113: at least 1024 for 10 voice sessions)."
  type        = number
  default     = 1024

  validation {
    condition     = contains([1024, 2048, 4096], var.practice_task_cpu)
    error_message = "practice_task_cpu must be at least 1024 (1024, 2048, or 4096) for MAX_SESSIONS = 10 (D-113)."
  }
}

variable "practice_task_memory" {
  description = "Fargate memory (MiB) for practice tasks (D-113: Fargate minimum 2048 MiB for 1024 CPU)."
  type        = number
  default     = 2048

  validation {
    condition     = var.practice_task_memory >= 2048
    error_message = "practice_task_memory must be at least 2048 MiB (Fargate minimum for 1024 CPU)."
  }
}

variable "certificate_arn" {
  description = "ACM certificate for HTTPS/WSS, in this region. Empty: plain HTTP listener, reachable only from http_ingress_cidrs."
  type        = string
  default     = ""

  validation {
    condition     = var.certificate_arn == "" || try(split(":", var.certificate_arn)[3], "") == var.region
    error_message = "certificate_arn must be a certificate of this stack's region."
  }
}

# This region's public addresses. Each region has its own.
variable "api_url" {
  description = "Public address of this region's API, https://<host> (IGNIS_API_URL): web builds, webhooks and the region directory use it."
  type        = string
  default     = null

  validation {
    condition     = var.api_url == null || can(regex("^https://[A-Za-z0-9.-]+$", var.api_url))
    error_message = "api_url must be https://<host> with no port and no path."
  }
}

variable "practice_url" {
  description = "IGNIS_PRACTICE_URL, wss://<host>: only if practice sockets do not go through this stack's load balancer. Null: they do."
  type        = string
  default     = null

  validation {
    condition     = var.practice_url == null || can(regex("^wss://[A-Za-z0-9.-]+(:[0-9]{1,5})?$", var.practice_url))
    error_message = "practice_url must be wss://host[:port] with no path."
  }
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

variable "sign_in_other_origins" {
  description = "Other regions' web app origins, https://<host>, that may start a sign-in here and do nothing else (IGNIS_SIGN_IN_ORIGINS)."
  type        = list(string)
  default     = []

  validation {
    condition = alltrue([
      for o in var.sign_in_other_origins : can(regex("^https://[a-z0-9-]+([.][a-z0-9-]+)*(:[0-9]{1,5})?$", o)) && !endswith(o, ":443")
    ])
    error_message = "Each origin is https://host[:port] in lower case, with no path, no \"*\" and no :443."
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

# The region directory (D-095): one for all regions, so enable it in one stack per environment.
variable "directory_enabled" {
  description = "Create the region directory in this stack."
  type        = bool
  default     = false

  validation {
    condition     = !var.directory_enabled || var.directory_certificate_arn != ""
    error_message = "The region directory is served over HTTPS only: set directory_certificate_arn."
  }
}

variable "directory_certificate_arn" {
  description = "ACM certificate of the directory's host name, in this region."
  type        = string
  default     = ""

  validation {
    condition     = var.directory_certificate_arn == "" || try(split(":", var.directory_certificate_arn)[3], "") == var.region
    error_message = "directory_certificate_arn must be a certificate of this stack's region."
  }
}

# Written by the operator. Company domains only: never an address or a person.
variable "directory_entries" {
  description = "The directory's entries: email domain, region and that region's API address."
  type = list(object({
    domain  = string
    region  = string
    api_url = string
  }))
  default = []

  validation {
    condition = alltrue([
      for e in var.directory_entries :
      can(regex("^[a-z0-9-]+([.][a-z0-9-]+)+$", e.domain)) &&
      can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]$", e.region)) &&
      can(regex("^https://[A-Za-z0-9.-]+$", e.api_url))
    ])
    error_message = "Each entry needs a lower-case domain (not an email address), a region name and an https api_url with no port and no path."
  }

  validation {
    condition     = length(distinct([for e in var.directory_entries : e.domain])) == length(var.directory_entries)
    error_message = "A domain can be in the directory only once."
  }
}

variable "directory_allowed_origins" {
  description = "Browser origins that may read the directory's replies (CORS), https://<host>: each region's web app."
  type        = list(string)
  default     = []

  validation {
    condition = alltrue([
      for o in var.directory_allowed_origins : can(regex("^https://[a-z0-9-]+([.][a-z0-9-]+)*(:[0-9]{1,5})?$", o)) && !endswith(o, ":443")
    ])
    error_message = "Each origin is https://host[:port] in lower case, with no path, no \"*\" and no :443."
  }
}

variable "directory_image_tag" {
  description = "Tag of the directory's image in its ECR repository."
  type        = string
  default     = "unset"
}

variable "directory_desired_count" {
  description = "Directory tasks. 0 until an image exists."
  type        = number
  default     = 0
}

variable "directory_rate_limit" {
  description = "Requests one address may make to the directory in 60 seconds before it gets 429."
  type        = number
  default     = 100

  validation {
    condition     = var.directory_rate_limit >= 10
    error_message = "directory_rate_limit must be at least 10 (the firewall's minimum)."
  }
}

variable "alarm_emails" {
  description = "Email addresses subscribed to operational and security alarms (CC7.2, CC7.3)."
  type        = list(string)
  default     = []
}

variable "alarm_owner" {
  description = "Named person or team responsible for watching operational and security alarms."
  type        = string
  default     = "operations"

  validation {
    condition     = length(trimspace(var.alarm_owner)) > 0
    error_message = "alarm_owner must name who watches the alarms."
  }
}

variable "audit_log_retention_days" {
  description = "Days to retain CloudTrail account activity events in S3 and CloudWatch."
  type        = number
  default     = 365

  validation {
    condition     = var.audit_log_retention_days >= 90
    error_message = "audit_log_retention_days must be at least 90."
  }
}

variable "security_log_retention_days" {
  description = "Days to retain VPC flow logs and load balancer access logs."
  type        = number
  default     = 90

  validation {
    condition     = var.security_log_retention_days >= 30
    error_message = "security_log_retention_days must be at least 30."
  }
}
