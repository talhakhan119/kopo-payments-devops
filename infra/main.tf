locals {
  name_prefix = "kopo-payments-${var.environment}"
}

module "network" {
  source = "./modules/network"

  name_prefix        = local.name_prefix
  aws_region         = var.aws_region
  vpc_cidr           = var.vpc_cidr
  single_nat_gateway = var.single_nat_gateway
}

module "dynamodb" {
  source = "./modules/dynamodb"

  table_name                  = local.name_prefix
  deletion_protection_enabled = var.deletion_protection_enabled
}

module "ecs_service" {
  source = "./modules/ecs_service"

  name_prefix         = local.name_prefix
  environment         = var.environment
  aws_region          = var.aws_region
  vpc_id              = module.network.vpc_id
  public_subnet_ids   = module.network.public_subnet_ids
  private_subnet_ids  = module.network.private_subnet_ids
  dynamodb_table_name = module.dynamodb.table_name
  dynamodb_table_arn  = module.dynamodb.table_arn
  image_uri           = var.image_uri
  acm_certificate_arn = var.acm_certificate_arn
  desired_count       = var.desired_count
  task_cpu            = var.task_cpu
  task_memory         = var.task_memory
}

module "observability" {
  source = "./modules/observability"

  name_prefix             = local.name_prefix
  alb_arn_suffix          = module.ecs_service.alb_arn_suffix
  target_group_arn_suffix = module.ecs_service.target_group_arn_suffix
  dynamodb_table_name     = module.dynamodb.table_name
  alert_email             = var.alert_email
  five_xx_threshold       = var.five_xx_threshold
}

module "github_oidc" {
  source = "./modules/github_oidc"

  name_prefix          = local.name_prefix
  environment          = var.environment
  github_repository    = var.github_repository
  state_bucket_name    = var.state_bucket_name
  create_oidc_provider = var.create_oidc_provider
}
