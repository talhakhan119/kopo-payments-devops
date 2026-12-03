# KOPO DevOps Home Assignment — Payments API on AWS

A production-minded, idempotent Node.js Payments API deployed to AWS ECS Fargate across two isolated environments (`staging` and `production`) using a single reusable Terraform codebase, GitHub Actions OIDC CI/CD, and zero static AWS keys.

---

## Repository Structure

```text
.
├── app/                         # Part 1: Node.js API, unit tests, ESLint, non-root Dockerfile
├── infra/                       # Part 2: Single shared Terraform root + reusable modules
│   ├── bootstrap/               # One-time S3 remote state bucket setup
│   ├── envs/                    # Environment-specific .tfvars and .backend.hcl (no copy-pasted folders)
│   └── modules/                 # network, dynamodb, ecs_service, observability, github_oidc
├── .github/workflows/           # Part 3: PR validation (pr.yml) & post-merge deploy (deploy.yml)
├── scripts/                     # LocalStack init, smoke test, and DynamoDB PITR restore drill
├── docs/
│   ├── part4-security-review.md # Part 4: 11 security & reliability findings with fixes
│   └── part5-operations.md      # Part 5: 9 PM incident response + PITR restore drill write-up
└── docker-compose.yml           # $0 local setup (LocalStack + payments-api)
```

---

## Architecture Diagram

```mermaid
flowchart LR
    Client["Client / Webhook"] -->|"HTTPS :443 (HTTP :80 -> 301)"| ALB["Public ALB (TLS 1.3)"]
    subgraph VPC["VPC (2 AZs)"]
        subgraph Pub["Public Subnets"]
            ALB
            NAT["NAT Gateway (1x staging / 2x prod)"]
        end
        subgraph Priv["Private Subnets (no public IP)"]
            ECS["ECS Fargate Tasks (non-root, read-only FS)"]
        end
        VPCE["DynamoDB VPC Gateway Endpoint (free)"]
    end

    ALB -->|"HTTP :3000 (ALB SG only)"| ECS
    ECS -->|"Least-priv IAM (own table only)"| VPCE --> DDB["DynamoDB (PITR + Deletion Protection)"]
    ECS -.->|"Startup secret injection"| SM["AWS Secrets Manager"]
    ECS -.->|"Structured JSON logs"| CW["CloudWatch Logs & Alarms"]
    ALB -.->|"5xx & Unhealthy Hosts"| CW
    DDB -.->|"Read/Write Throttles"| CW
    CW --> SNS["SNS Alerts Topic"]
```

---

## How to Run It

### 1. Local Tests & Linting (No Docker / No AWS Needed)

```bash
cd app
npm ci
npm run lint
npm test
```

### 2. Full Local Stack with DynamoDB via LocalStack ($0 Cost)

```bash
docker compose up --build -d
./scripts/smoke-test.sh http://127.0.0.1:3000
docker compose down -v
```

### 3. Validate Terraform Locally

```bash
cd infra
terraform fmt -check -recursive
terraform init -backend=false
terraform validate
```

### 4. Deploy to AWS (Staging & Production)

1. **Bootstrap remote state bucket (one-time):**
   ```bash
   cd infra/bootstrap
   terraform init && terraform apply
   ```
2. **Update placeholders** in `infra/envs/staging.tfvars`, `infra/envs/staging.backend.hcl`, `infra/envs/production.tfvars`, and `infra/envs/production.backend.hcl` with your AWS Account ID and GitHub `owner/repo`.
3. **Initial staging apply** (creates GitHub OIDC provider + read-only plan role + deploy role):
   ```bash
   cd infra
   terraform init -backend-config=envs/staging.backend.hcl
   terraform apply -var-file=envs/staging.tfvars
   ```
4. **Configure GitHub Repository Settings:**
   - **Actions -> Variables:** Set `AWS_PLAN_ROLE_ARN_STAGING`, `AWS_PLAN_ROLE_ARN_PRODUCTION`, `AWS_DEPLOY_ROLE_ARN_STAGING`, `AWS_DEPLOY_ROLE_ARN_PRODUCTION`, `ECR_REPOSITORY`, and `AWS_REGION`.
   - **Environments:** Create `staging` and `production`. On `production`, enable **Required Reviewers** to enforce manual approval before production deploys.
5. **Tear down after review ($0 ongoing cost):**
   - Temporarily set `deletion_protection_enabled = false` in `envs/<env>.tfvars` and run `terraform apply`, then `terraform destroy -var-file=envs/<env>.tfvars`.

---

## HTTPS Certificate Note

In a real production account with a registered domain (e.g., `api.kopopay.com`), an ACM certificate is provisioned with DNS validation via Route 53 and passed into Terraform via `var.acm_certificate_arn`. Because this assignment must cost $0 (no purchased domain), `infra/modules/ecs_service` automatically generates a self-signed RSA 2048 certificate via the `tls` provider and imports it into ACM whenever `var.acm_certificate_arn == ""`. The ALB still enforces **HTTP -> HTTPS 301 redirect** and **`ELBSecurityPolicy-TLS13-1-2-2021-06`**.

---

## Estimated Monthly Cost in a Real AWS Account (`us-east-1`)

Assuming light-to-moderate launch traffic (~1M requests/month, 1 GB DynamoDB storage, 5 GB logs):

| Resource | Staging (1 task, 1 NAT) | Production (2 tasks, 2 NATs HA) | Notes |
| :--- | ---: | ---: | :--- |
| **ECS Fargate** | ~$9.00 (0.25 vCPU / 0.5 GB × 1) | ~$36.00 (0.5 vCPU / 1 GB × 2) | On-demand 24/7 |
| **Application Load Balancer** | ~$18.00 | ~$22.00 | Fixed hourly + LCU |
| **NAT Gateway** | ~$33.00 (1 AZ) | ~$66.00 (2 AZs HA) | Hourly + minimal data (DynamoDB uses free VPC Gateway Endpoint) |
| **DynamoDB (On-Demand + PITR)** | ~$1.50 | ~$5.00 | PAY_PER_REQUEST + PITR (~$0.20/GB-mo) |
| **Secrets Manager (1 secret)** | $0.40 | $0.40 | Per secret/month |
| **CloudWatch Logs & Alarms + SNS** | ~$2.00 | ~$5.00 | 14-day staging / 90-day prod retention |
| **ECR & S3 State** | ~$0.50 | ~$0.50 | Lifecycle keeps last 20 images |
| **Estimated Monthly Total** | **~$64 / month** | **~$135 / month** | **Combined: ~$199 / month** |

> **Cost-saving lever:** Replacing NAT Gateways with Interface VPC Endpoints (ECR, Secrets Manager, CloudWatch Logs) or using Fargate Spot in staging can reduce staging cost by ~$25–30/month.

---

## Key Architectural Decisions

1. **Zero copy-pasted Terraform folders:** Both `staging` and `production` share one root module (`infra/`) and five composable modules (`network`, `dynamodb`, `ecs_service`, `observability`, `github_oidc`), separated cleanly by `envs/<env>.tfvars` and `envs/<env>.backend.hcl` with isolated S3 state keys and S3 native locking (`use_lockfile = true`).
2. **Atomic idempotency in DynamoDB:** `POST /payments` uses a conditional write (`attribute_not_exists(idempotencyKey)`) plus a SHA-256 hash of `{ amountMinor, currency }`. Replays with the same body return the original response (`200 OK`, `Idempotency-Replayed: true`); replays with a different body return `409 Conflict` to prevent silent financial mismatches.
3. **Immutable build-once, deploy-by-digest pipeline:** The Docker image is built once on merge to `main`, tagged by `${{ github.sha }}`, pushed to an `IMMUTABLE` ECR repository, and promoted from staging to production by its exact `sha256` digest—guaranteeing bit-for-bit parity.
4. **Defense-in-depth IAM & runtime hardening:** Separate GitHub OIDC plan (read-only + explicit `Deny` on `secretsmanager:GetSecretValue`) and deploy roles (restricted to `main` and GitHub Environments); ECS tasks run in private subnets as non-root with `readonlyRootFilesystem = true`, dropped Linux capabilities, and a task role scoped strictly to its own DynamoDB table.
5. **Safe releases:** ECS deployment circuit breaker with automatic rollback is enabled, alongside CloudWatch alarms for 5xx errors, unhealthy hosts, and DynamoDB throttles routed to SNS.

### What I Would Do Next (With More Time)

- Add **AWS WAF** on the ALB with rate limiting and managed OWASP rules.
- Upgrade ECS rolling deploys to **AWS CodeDeploy Blue/Green or Canary** with automated rollback tied directly to CloudWatch 5xx alarms.
- Add **KMS Customer Managed Keys (CMK)** for DynamoDB, Secrets Manager, ECR, and SNS encryption with automatic key rotation.
- Add **Checkov / tfsec** static IaC security scanning in `pr.yml` and **OpenTelemetry** distributed tracing.

---

## Pipeline Runs & Evidence

- **PR Checks workflow (`.github/workflows/pr.yml`):** _Add link/screenshot of your passing PR workflow run here after pushing to GitHub._
- **Build & Deploy workflow (`.github/workflows/deploy.yml`):** _Add link/screenshot of your passing deploy workflow run here._
- **Part 4 Security Review:** See [`docs/part4-security-review.md`](docs/part4-security-review.md).
- **Part 5 Operations & PITR Restore Drill:** See [`docs/part5-operations.md`](docs/part5-operations.md).

---

## AI Tools Used

I used Gemini (Antigravity) as a coding assistant to speed up scaffolding the Express routes, Terraform module boilerplate, and Markdown formatting. All application logic, IAM/network boundaries, workflows, and Terraform configs were reviewed and validated locally (`npm run lint`, `npm test`, `terraform fmt`, `terraform validate`).

