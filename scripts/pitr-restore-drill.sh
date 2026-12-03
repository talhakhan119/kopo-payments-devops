#!/usr/bin/env bash
set -euo pipefail

# DynamoDB Point-in-Time Recovery (PITR) Restore Drill for staging
# Usage:
#   AWS real account:  ./scripts/pitr-restore-drill.sh
#   LocalStack:        AWS_ENDPOINT_URL=http://localhost:4566 ./scripts/pitr-restore-drill.sh

REGION="${AWS_REGION:-us-east-1}"
SOURCE_TABLE="${SOURCE_TABLE:-kopo-payments-staging}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
TARGET_TABLE="${SOURCE_TABLE}-restored-${STAMP}"
RESTORE_TIME="${RESTORE_TIME:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"

AWS_ARGS=(--region "${REGION}")
if [ -n "${AWS_ENDPOINT_URL:-}" ]; then
  AWS_ARGS+=(--endpoint-url "${AWS_ENDPOINT_URL}")
fi

echo "=== Step 1: Verify PITR is enabled on ${SOURCE_TABLE} ==="
aws dynamodb describe-continuous-backups \
  "${AWS_ARGS[@]}" \
  --table-name "${SOURCE_TABLE}" \
  --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription'

echo "=== Step 2: Restore ${SOURCE_TABLE} -> ${TARGET_TABLE} at ${RESTORE_TIME} ==="
aws dynamodb restore-table-to-point-in-time \
  "${AWS_ARGS[@]}" \
  --source-table-name "${SOURCE_TABLE}" \
  --target-table-name "${TARGET_TABLE}" \
  --restore-date-time "${RESTORE_TIME}" \
  --query 'TableDescription.{TableName:TableName,TableStatus:TableStatus,CreationDateTime:CreationDateTime}'

echo "=== Step 3: Wait for restored table to become ACTIVE ==="
aws dynamodb wait table-exists "${AWS_ARGS[@]}" --table-name "${TARGET_TABLE}"

echo "=== Step 4: Verification checks (item count & sample records) ==="
SOURCE_COUNT=$(aws dynamodb scan "${AWS_ARGS[@]}" --table-name "${SOURCE_TABLE}" --select COUNT --query 'Count' --output text)
RESTORED_COUNT=$(aws dynamodb scan "${AWS_ARGS[@]}" --table-name "${TARGET_TABLE}" --select COUNT --query 'Count' --output text)
echo "Source table item count:   ${SOURCE_COUNT}"
echo "Restored table item count: ${RESTORED_COUNT}"

echo "Sample items from ${TARGET_TABLE}:"
aws dynamodb scan "${AWS_ARGS[@]}" --table-name "${TARGET_TABLE}" --limit 5

echo "=== Drill complete. Tear down temporary table when verified: ==="
echo "aws dynamodb delete-table ${AWS_ARGS[*]} --table-name ${TARGET_TABLE}"
