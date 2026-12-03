resource "aws_dynamodb_table" "payments" {
  name                        = var.table_name
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "idempotencyKey"
  deletion_protection_enabled = var.deletion_protection_enabled

  attribute {
    name = "idempotencyKey"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }

  server_side_encryption {
    enabled = true
  }

  tags = {
    Name = var.table_name
  }
}
