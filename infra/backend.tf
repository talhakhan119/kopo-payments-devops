terraform {
  # Configured per environment via:
  #   terraform init -backend-config=envs/<env>.backend.hcl
  # Each environment has its own state key and S3 native state locking (use_lockfile = true).
  backend "s3" {}
}
