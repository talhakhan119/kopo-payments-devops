import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { log } from "./logger.js";
import { DynamoPaymentStore } from "./store.js";

const config = loadConfig();
const store = new DynamoPaymentStore({
  region: config.awsRegion,
  tableName: config.tableName,
  endpoint: config.dynamoEndpoint
});

const app = createApp({ store, config });

const server = app.listen(config.port, "0.0.0.0", () => {
  log("info", "Payments API listening", {
    port: config.port,
    environment: config.nodeEnv,
    tableName: config.tableName
  });
});

function shutdown(signal) {
  log("info", "Received shutdown signal, draining connections", { signal });
  server.close(() => {
    log("info", "HTTP server closed cleanly");
    process.exit(0);
  });
  setTimeout(() => {
    log("error", "Forced shutdown after timeout");
    process.exit(1);
  }, 10000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
