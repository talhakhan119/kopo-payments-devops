# Part 5: Operations Runbook (Incident Response & Restore Drill)

---

## 1. Incident Response: 9 PM Post-Deploy 10% 5xx & Payment Provider Webhook Timeouts

### First 15 Minutes (Triage & Stabilization)

| Time | Action | Goal |
| :--- | :--- | :--- |
| **0–2 min** | Acknowledge the SNS/PagerDuty alert (`alb-5xx-high`). Declare a SEV-1 incident in `#incidents`, assign Incident Commander, and post an initial status ("Investigating elevated 5xx and webhook timeouts following 9 PM release"). | Clear ownership; stop parallel changes/deploys. |
| **2–5 min** | Confirm scope and correlate with the 9 PM release: check **ALB CloudWatch metrics** (`HTTPCode_Target_5XX_Count`, `TargetResponseTime`, `UnHealthyHostCount`), **ECS Service Events**, and **GitHub Actions** to verify the exact image digest and Terraform diff that just rolled out. | Confirm whether the regression is isolated to the new task revision or an upstream provider outage. |
| **5–10 min** | Inspect **CloudWatch Logs** (`/ecs/kopo-payments-production`) filtered for `level: "error"` and **DynamoDB metrics** (`ReadThrottleEvents`, `WriteThrottleEvents`, `SystemErrors`). Specifically check for: (a) unhandled exceptions / bad secret or env config, (b) slow/hanging outbound calls to the payment provider causing request pile-up and webhook timeouts, or (c) partial fleet failure (e.g., 1 of N tasks misconfigured or OOM-killed). | Identify immediate symptom and confirm rollback safety (check whether any irreversible DB schema change was part of the deploy). |
| **10–15 min** | **Bias to action — restore payments first, debug second.** Because 10% of live payments are failing right after a deploy and our DynamoDB schema is additive/backward-compatible, decide to **roll back immediately** rather than live-patching at 9 PM. | Minimize revenue loss, double-charge risk, and webhook retry storms. |

### The Rollback

1. **Freeze deploys:** Cancel any queued runs in GitHub Actions (`deploy.yml`).
2. **Revert to the previous known-good immutable image digest:**
   - **Fastest path (ECS task definition rollback — ~60–90 seconds):**
     ```bash
     # Identify previous stable task definition revision
     aws ecs describe-services \
       --cluster kopo-payments-production-cluster \
       --services kopo-payments-production-service \
       --query 'services[0].deployments'

     # Roll back to previous revision (N-1)
     aws ecs update-service \
       --cluster kopo-payments-production-cluster \
       --services kopo-payments-production-service \
       --task-definition kopo-payments-production:<PREVIOUS_REVISION>

     aws ecs wait services-stable \
       --cluster kopo-payments-production-cluster \
       --services kopo-payments-production-service
     ```
   - **Git/Terraform alignment:** Immediately revert the offending commit on `main` (`git revert <sha>`) so Terraform state and GitHub Actions match the rolled-back digest and do not re-deploy the broken image on the next run.
3. **Verify recovery:** Confirm `HTTPCode_Target_5XX_Count` returns to `0`, `TargetResponseTime` drops back to baseline, `UnHealthyHostCount == 0`, and payment provider webhooks return `2xx` within SLA.
4. **Reconcile in-flight payments:** Trigger or allow the payment provider's webhook retry queue to redeliver timed-out webhooks. Because every payment uses an `Idempotency-Key` with conditional DynamoDB writes, retries safely converge without double-charging customers. Cross-check any failed 5xx payment IDs against the provider's settlement dashboard.

### How We Prevent It From Happening Again

1. **Progressive delivery (Canary / Blue-Green):** Shift from all-at-once rolling deploys to **AWS CodeDeploy blue/green or weighted canary** (e.g., 10% traffic for 5 minutes) with **automatic rollback** wired directly to the CloudWatch `alb-5xx-high` and `TargetResponseTime` alarms (in addition to ECS deployment circuit breaker).
2. **Webhook & latency smoke tests in staging:** Extend `scripts/smoke-test.sh` to exercise webhook processing and assert p95 latency thresholds before production approval is unlocked.
3. **Strict outbound timeouts & async webhook handling:** Enforce explicit HTTP timeouts on outbound calls and acknowledge provider webhooks quickly (`202 Accepted` after signature verification + enqueueing to SQS) so downstream latency never causes webhook timeouts.
4. **Deployment hygiene:** Avoid non-emergency 9 PM production releases (enforce business-hours deploy windows) and run a blameless post-mortem within 48 hours with tracked action items.

---

## 2. DynamoDB Point-in-Time Recovery (PITR) Restore Drill (Staging)

### Commands Executed

The full automated drill script is included in [`scripts/pitr-restore-drill.sh`](../scripts/pitr-restore-drill.sh). It works identically against AWS Free Tier or LocalStack (`AWS_ENDPOINT_URL=http://localhost:4566`).

```bash
# 1. Confirm PITR is ENABLED and check earliest/latest restorable timestamps
aws dynamodb describe-continuous-backups \
  --region us-east-1 \
  --table-name kopo-payments-staging \
  --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription'

# 2. Restore to a brand-new table (never overwrite the live table in place)
aws dynamodb restore-table-to-point-in-time \
  --region us-east-1 \
  --source-table-name kopo-payments-staging \
  --target-table-name kopo-payments-staging-restored-20261203-180000 \
  --restore-date-time "2026-12-03T12:45:00Z"

# 3. Wait until the restored table status is ACTIVE
aws dynamodb wait table-exists \
  --region us-east-1 \
  --table-name kopo-payments-staging-restored-20261203-180000

# 4. Compare item counts & inspect sample records
aws dynamodb scan --region us-east-1 --table-name kopo-payments-staging --select COUNT
aws dynamodb scan --region us-east-1 --table-name kopo-payments-staging-restored-20261203-180000 --select COUNT
aws dynamodb scan --region us-east-1 --table-name kopo-payments-staging-restored-20261203-180000 --limit 5
```

> **Note on restore drill evidence:** Run `./scripts/pitr-restore-drill.sh` against your AWS staging table (or LocalStack) and paste/attach the terminal output or screenshot here before submitting. Afterwards, delete the temporary restored table (`aws dynamodb delete-table --table-name kopo-payments-staging-restored-<timestamp>`) so it incurs $0 cost.

### How We Verify Restored Data Before Using It

Before pointing staging (or production) traffic at a restored table, we run five validation checks:

1. **Table configuration parity:** DynamoDB PITR restores table data and schema, **not** PITR settings, deletion protection, tags, CloudWatch alarms, or IAM policies. Re-enable PITR and deletion protection and verify IAM permissions on the restored table before cutover.
2. **Row count & boundary timestamp check:** Compare item count against expected pre-incident count and verify the maximum `createdAt` timestamp matches the exact intended restore point (confirming no post-corruption writes leaked in).
3. **Financial & schema integrity:** Run a read-only reconciliation script verifying every record has a valid `idempotencyKey`, `paymentId`, integer `amountMinor > 0`, valid 3-letter `currency`, and `requestHash`; sum `amountMinor` per currency and compare against the payment provider's settlement report / audit logs up to the restore timestamp.
4. **Spot-check known canary/anchor transactions:** Fetch 5–10 known payment `idempotencyKey`s (including recent ones just before the restore point) and confirm exact payload equality.
5. **Read-only application smoke test before cutover:** Point a staging ECS task at the restored table name (`PAYMENTS_TABLE_NAME`), replay a known `Idempotency-Key` to confirm `200 OK` with `Idempotency-Replayed: true` (proving idempotency protection is intact), and only then cut over or backfill delta records that occurred after the restore timestamp.
