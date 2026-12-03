variable "name_prefix" {
  type        = string
  description = "Prefix for resource names (e.g. kopo-payments-staging)"
}

variable "aws_region" {
  type        = string
  description = "AWS region for VPC endpoints"
}

variable "vpc_cidr" {
  type        = string
  description = "CIDR block for the VPC"
}

variable "single_nat_gateway" {
  type        = bool
  default     = true
  description = "Use a single NAT Gateway (cost saving for staging) vs one per AZ (HA for production)"
}
