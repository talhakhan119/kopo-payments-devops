#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${1:-http://127.0.0.1:3000}"
IDEM_KEY="smoke-$(date +%s)-$$"

echo "1. Checking GET ${BASE_URL}/health..."
HEALTH=$(curl -sfk "${BASE_URL}/health")
echo "   Health response: ${HEALTH}"

echo "2. Creating payment with Idempotency-Key=${IDEM_KEY}..."
FIRST=$(curl -sfk -X POST "${BASE_URL}/payments" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: ${IDEM_KEY}" \
  -d '{"amountMinor": 25000, "currency": "NGN"}')
echo "   First response:  ${FIRST}"

echo "3. Replaying same request to verify idempotency..."
SECOND=$(curl -sfk -X POST "${BASE_URL}/payments" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: ${IDEM_KEY}" \
  -d '{"amountMinor": 25000, "currency": "NGN"}')
echo "   Second response: ${SECOND}"

if [ "${FIRST}" != "${SECOND}" ]; then
  echo "ERROR: Idempotent replay did not match original response!"
  exit 1
fi

echo "4. Verifying 409 Conflict when same Idempotency-Key is sent with a different body..."
CONFLICT_CODE=$(curl -sk -o /dev/null -w "%{http_code}" -X POST "${BASE_URL}/payments" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: ${IDEM_KEY}" \
  -d '{"amountMinor": 99999, "currency": "NGN"}')

if [ "${CONFLICT_CODE}" != "409" ]; then
  echo "ERROR: Expected HTTP 409 on payload mismatch, got ${CONFLICT_CODE}"
  exit 1
fi

echo "Smoke test PASSED!"
