output "alb_https_url" {
  description = "HTTPS endpoint for the payments API"
  value       = "https://${module.ecs_service.alb_dns_name}"
}

output "ecr_repository_url" {
  value = module.ecs_service.ecr_repository_url
}

output "ecs_cluster_name" {
  value = module.ecs_service.ecs_cluster_name
}

output "ecs_service_name" {
  value = module.ecs_service.ecs_service_name
}

output "dynamodb_table_name" {
  value = module.dynamodb.table_name
}

output "sns_topic_arn" {
  value = module.observability.sns_topic_arn
}

output "github_plan_role_arn" {
  value = module.github_oidc.plan_role_arn
}

output "github_deploy_role_arn" {
  value = module.github_oidc.deploy_role_arn
}
