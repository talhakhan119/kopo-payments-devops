#!/usr/bin/env bash
set -euo pipefail

echo "Initializing LocalStack resources for kopo-payments-staging..."

awslocal dynamodb create-table \
  --table-name kopo-payments-staging \
  --attribute-definitions AttributeName=idempotencyKey,AttributeType=S \
  --key-schema AttributeName=idempotencyKey,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST \
  --region us-east-1 || true

awslocal dynamodb update-continuous-backups \
  --table-name kopo-payments-staging \
  --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true \
  --region us-east-1 || true

awslocal secretsmanager create-secret \
  --name kopo-payments-staging/app-secret \
  --secret-string "localstack-demo-secret-value" \
  --region us-east-1 || true

echo "LocalStack initialization complete."
