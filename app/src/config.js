export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || "development";
  const port = Number.parseInt(env.PORT || "3000", 10);
  const awsRegion = env.AWS_REGION || "us-east-1";
  const tableName = env.PAYMENTS_TABLE_NAME || "kopo-payments-staging";
  const dynamoEndpoint = env.DYNAMODB_ENDPOINT || undefined;
  const appSecret = env.APP_SECRET || "";

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }

  if ((nodeEnv === "production" || nodeEnv === "staging") && !appSecret) {
    throw new Error("APP_SECRET must be injected at startup from Secrets Manager");
  }

  return {
    nodeEnv,
    port,
    awsRegion,
    tableName,
    dynamoEndpoint,
    hasAppSecret: Boolean(appSecret)
  };
}
