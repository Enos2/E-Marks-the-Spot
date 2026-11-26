/**
 * File: server/src/server.ts
 * Purpose: Process entry point for E Marks the Spot: creates the HTTP server with safe timeouts, starts listening,
 *          and shuts down gracefully (SIGINT/SIGTERM) while logging unhandled errors.
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: Do not run migrations automatically here. Use "npm run migrate" (or migrate:prod) as a deliberate deployment step.
 */
import http from "node:http";
import { env, logger } from "./config/config";
import { closePool } from "./db/database";
import { createApp } from "./app";

const app = createApp();
const server = http.createServer(app);

// Defences against slow-request (Slowloris-style) attacks.
server.requestTimeout = 30_000;
server.headersTimeout = 35_000;
server.keepAliveTimeout = 61_000;

server.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, "E Marks the Spot server is listening");
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Shutting down gracefully");

  const forceExit = setTimeout(() => {
    logger.error("Forced shutdown after timeout");
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  server.close(async () => {
    try {
      await closePool();
    } finally {
      process.exit(0);
    }
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (reason) => {
  logger.error({ reason }, "Unhandled promise rejection");
});
process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "Uncaught exception - exiting");
  process.exit(1);
});

// File: server/src/server.ts
// End of file