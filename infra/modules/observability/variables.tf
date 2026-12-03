variable "name_prefix" {
  type = string
}

variable "alb_arn_suffix" {
  type = string
}

variable "target_group_arn_suffix" {
  type = string
}

variable "dynamodb_table_name" {
  type = string
}

variable "alert_email" {
  type        = string
  default     = ""
  description = "Optional email address to subscribe to the SNS alert topic"
}

variable "five_xx_threshold" {
  type    = number
  default = 5
}
