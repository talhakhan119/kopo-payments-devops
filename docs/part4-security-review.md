# Part 4: Security & Reliability Review ("Find the Problems")

Below are **11 critical vulnerabilities and reliability defects** identified in the provided GitHub Actions and Terraform snippet, why each poses a severe risk for a payments company (financial loss, PCI-DSS / regulatory failure, fraud, or outage), and the corrected implementation.

---

## 1. `pull_request_target` + Checking Out Untrusted PR Head SHA ("Pwn Request")

- **Where:** `on: pull_request_target:` combined with `actions/checkout@v4` using `ref: ${{ github.event.pull_request.head.sha }}`.
- **Why it is dangerous for a payments company:** `pull_request_target` runs in the context of the base repository with **access to production secrets and write tokens**. Checking out and executing code from the PR head (`docker build`, `terraform apply`) lets any external contributor or compromised fork steal AWS credentials, exfiltrate `DB_PASSWORD`, or backdoor the payments API before review.
- **Fix:** Use `pull_request` for PR validation (never `pull_request_target`), restrict `permissions` to read-only, and never deploy or expose production secrets on PRs.

```yaml
on:
  pull_request:
    branches: [main]

permissions:
  contents: read
  id-token: write
```

---

## 2. Long-Lived Static AWS Access Keys in GitHub Secrets

- **Where:** `aws-access-key-id: ${{ secrets.AWS_KEY }}` and `aws-secret-access-key: ${{ secrets.AWS_SECRET }}`.
- **Why it is dangerous for a payments company:** Static IAM user keys do not expire automatically, are difficult to rotate without downtime, and if leaked (via logs, compromised runner, or insider threat) give persistent access to payment infrastructure and customer financial data.
- **Fix:** Use **GitHub OIDC** (`role-to-assume`) to mint short-lived STS credentials scoped strictly to repository, branch, and GitHub Environment, with separate read-only plan and deploy roles.

```yaml
- uses: aws-actions/configure-aws-credentials@v4
  with:
    role-to-assume: ${{ vars.AWS_PLAN_ROLE_ARN_STAGING }}
    aws-region: us-east-1
```

---

## 3. Printing Secrets to CI/CD Build Logs

- **Where:** `run: echo "DB password is ${{ secrets.DB_PASSWORD }}"`.
- **Why it is dangerous for a payments company:** Secret values should never be echoed or interpolated into shell commands. Even though GitHub attempts to mask registered secrets, encoding/splitting/formatting bypasses masking, and logs/artifacts can leak credentials to anyone with repo read access or third-party log aggregators.
- **Fix:** Remove the `echo` completely. Inject runtime secrets directly from **AWS Secrets Manager** into ECS tasks via the task definition `secrets` block—never pass production database credentials through CI shell scripts.

---

## 4. Mutable `:latest` Docker Tag & Building/Pushing on a Pull Request

- **Where:** `docker build -t $ECR/api:latest . && docker push $ECR/api:latest`.
- **Why it is dangerous for a payments company:**
  1. Pushing `:latest` on a PR overwrites the production image tag with unreviewed code.
  2. `:latest` is mutable—you cannot prove which commit is running in production for audit/compliance, staging and production can drift onto different images, and rollbacks become unreliable.
- **Fix:** Enable `image_tag_mutability = "IMMUTABLE"` on ECR. On PRs, build locally and scan with Trivy without pushing. After merge to `main`, build **once**, tag with `${{ github.sha }}`, and deploy the exact immutable **SHA256 image digest** (`<repo>@sha256:...`) to staging and then production.

---

## 5. `terraform apply -auto-approve` Running Automatically on Pull Requests

- **Where:** `run: terraform apply -auto-approve` inside a PR-triggered job.
- **Why it is dangerous for a payments company:** Any unreviewed PR immediately mutates or destroys live payment infrastructure (VPC, ALB, DynamoDB, IAM) with no plan review, no environment separation, and no approval gate.
- **Fix:** PRs may only run `terraform fmt -check`, `terraform validate`, and `terraform plan` using a **read-only** OIDC role. `terraform apply` runs only after merge to `main` (staging first with smoke tests, then production behind a required manual approval).

---

## 6. Local Terraform State Backend (`backend "local" {}`)

- **Where:** `terraform { backend "local" {} }`.
- **Why it is dangerous for a payments company:** GitHub Actions runners are ephemeral—the `.tfstate` file is destroyed when the job exits. Subsequent runs cannot track existing resources, causing duplicate infrastructure, failed applies, or accidental destruction. There is also **no state locking** (concurrent runs corrupt state) and no encryption/versioning at rest.
- **Fix:** Use a remote **S3 backend** with versioning, server-side encryption, separate state keys per environment (`staging/terraform.tfstate`, `production/terraform.tfstate`), and state locking (`use_lockfile = true`).

```hcl
terraform {
  backend "s3" {}
}
# Configured per env via -backend-config=envs/<env>.backend.hcl:
# bucket       = "kopo-payments-tfstate-<account-id>"
# key          = "production/terraform.tfstate"
# region       = "us-east-1"
# encrypt      = true
# use_lockfile = true
```

---

## 7. Overly Permissive IAM Policy (`dynamodb:*` on `*`)

- **Where:** `Action = "dynamodb:*"`, `Resource = "*"` on `aws_iam_role_policy.task`.
- **Why it is dangerous for a payments company:** Violates least privilege. If the API container is compromised (e.g., SSRF or dependency vulnerability), an attacker can read, tamper with, or **delete every DynamoDB table in the AWS account** (ledgers, user accounts, reconciliation logs, other environments).
- **Fix:** Restrict the task role strictly to the minimum data-plane actions on its own table ARN only:

```hcl
resource "aws_iam_role_policy" "task_dynamodb" {
  name = "${var.name_prefix}-dynamodb-least-priv"
  role = aws_iam_role.task.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"]
      Resource = [aws_dynamodb_table.payments.arn]
    }]
  })
}
```

---

## 8. Wide-Open Application Security Group (`0.0.0.0/0` on Ports `0–65535`)

- **Where:** `from_port = 0, to_port = 65535, protocol = "tcp", cidr_blocks = ["0.0.0.0/0"]` on `aws_security_group.app`.
- **Why it is dangerous for a payments company:** Exposes application containers directly to the entire internet on every TCP port, bypassing the ALB, TLS termination, WAF, and rate limiting, and exposing any debug/admin/metrics ports to direct attack.
- **Fix:** Run ECS tasks in **private subnets** (`assign_public_ip = false`) and allow ingress **only** on the application container port (`3000`) **only** from the ALB security group:

```hcl
resource "aws_security_group_rule" "app_in" {
  type                     = "ingress"
  from_port                = 3000
  to_port                  = 3000
  protocol                 = "tcp"
  security_group_id        = aws_security_group.ecs_tasks.id
  source_security_group_id = aws_security_group.alb.id
}
```

---

## 9. DynamoDB Missing Point-in-Time Recovery (PITR)

- **Where:** `aws_dynamodb_table.payments` has no `point_in_time_recovery` block.
- **Why it is dangerous for a payments company:** Without PITR, a bad code release, corrupted write, or accidental bulk deletion permanently destroys payment and idempotency records—making financial reconciliation impossible and violating audit/regulatory retention requirements.
- **Fix:** Enable PITR (`point_in_time_recovery { enabled = true }`), giving continuous per-second backups for the last 35 days.

---

## 10. DynamoDB Missing Deletion Protection & Explicit Encryption / Environment Isolation

- **Where:** `aws_dynamodb_table.payments` has `name = "payments"` (hardcoded, no environment prefix), no `deletion_protection_enabled = true`, and no explicit `server_side_encryption`.
- **Why it is dangerous for a payments company:** A misconfigured `terraform apply` or human mistake can permanently drop the live payments table. Hardcoding `"payments"` also prevents safe multi-environment isolation in the same account.
- **Fix:**

```hcl
resource "aws_dynamodb_table" "payments" {
  name                        = "kopo-payments-${var.environment}"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "idempotencyKey"
  deletion_protection_enabled = true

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
}
```

---

## 11. Missing CI Quality/Security Gates & Overly Broad Default Workflow Permissions

- **Where:** The workflow has no `permissions:` block, no linting, no unit tests, no container vulnerability scanning (Trivy), no `concurrency` control, and no staging-to-production promotion gate.
- **Why it is dangerous for a payments company:** Broken payment logic (e.g., broken idempotency causing double charges) or critical CVEs in base images ship straight to production unchecked, and overlapping deploys can race on Terraform state.
- **Fix:** Define minimal `permissions`, add `concurrency` (`cancel-in-progress: false` for deploys), require lint + unit tests + Trivy scan + `terraform validate/plan` on PRs, and require staging smoke tests + manual approval before production deploys.
