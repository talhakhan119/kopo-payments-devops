variable "environment" {
  type        = string
  description = "Target environment (staging or production)"

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be either 'staging' or 'production'."
  }
}

variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "vpc_cidr" {
  type        = string
  description = "VPC CIDR block for the environment"
}

variable "single_nat_gateway" {
  type        = bool
  default     = true
  description = "Single NAT gateway for staging cost optimization; false for production HA"
}

variable "desired_count" {
  type        = number
  default     = 1
  description = "Number of ECS Fargate tasks"
}

variable "task_cpu" {
  type    = number
  default = 256
}

variable "task_memory" {
  type    = number
  default = 512
}

variable "image_uri" {
  type        = string
  default     = ""
  description = "Immutable container image URI pinned by digest"
}

variable "acm_certificate_arn" {
  type        = string
  default     = ""
  description = "Optional real ACM certificate ARN; defaults to self-signed imported cert if empty"
}

variable "deletion_protection_enabled" {
  type        = bool
  default     = true
  description = "DynamoDB deletion protection (keep true; only set false during controlled teardown)"
}

variable "alert_email" {
  type        = string
  default     = ""
  description = "Email address for SNS alarm notifications"
}

variable "five_xx_threshold" {
  type    = number
  default = 5
}

variable "github_repository" {
  type        = string
  description = "GitHub repo (owner/repo) allowed to assume OIDC roles"
}

variable "state_bucket_name" {
  type        = string
  description = "Terraform remote state S3 bucket name"
}

variable "create_oidc_provider" {
  type        = bool
  default     = false
  description = "Create the AWS IAM GitHub OIDC provider (set true in one environment only)"
}
