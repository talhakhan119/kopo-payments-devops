variable "table_name" {
  type        = string
  description = "DynamoDB table name for payments"
}

variable "deletion_protection_enabled" {
  type        = bool
  default     = true
  description = "Enable DynamoDB deletion protection (must remain true in staging and production)"
}
