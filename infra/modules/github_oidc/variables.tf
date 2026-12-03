variable "name_prefix" {
  type = string
}

variable "environment" {
  type = string
}

variable "github_repository" {
  type        = string
  description = "GitHub repository in owner/repo format (e.g. talhakhanx/kopo-payments-devops)"
}

variable "state_bucket_name" {
  type        = string
  description = "S3 bucket storing Terraform state"
}

variable "create_oidc_provider" {
  type        = bool
  default     = false
  description = "Set true in one environment (e.g. staging) if the GitHub OIDC provider does not yet exist in the AWS account"
}
