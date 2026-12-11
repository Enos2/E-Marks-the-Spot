/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/server.ts
 * STATUS: UPDATED FILE - starts and stops the email worker (retries queued emails), and records crashes outside any request in the error tracker.
 *
 * PURPOSE:
 *   Process entry point for E Marks the Spot: creates the HTTP server with safe timeouts, starts listening, runs the scheduled cleanup
 *   job, the background jobs and the email worker, and shuts down gracefully (SIGINT/SIGTERM) while logging unhandled errors.
 *
 * DETAILED EXPLANATION:
 *   - TIMEOUTS protect against slow-request (Slowloris-style) attacks.
 *   - MAINTENANCE: 60 seconds after start, and then every hour, runMaintenance() (modules/admin/admin.ts) deletes expired tokens, old
 *     notifications, unused uploads, trashed marks/hunts and accounts older than 30 days, ends hunts past their end time, closes stale help alerts
 *     and wipes stale helper locations. A running job is never started twice at once. The job is idempotent, so running several server
 *     instances is safe (they just repeat harmless work). It is skipped when NODE_ENV=test.
 *   - BACKGROUND JOBS: startJobs() (jobs/runner.ts) checks every minute which jobs in jobs/jobs.ts are due: the hourly roll-up of feed counters into daily totals, the daily cleanups, and the
 *     weekly opt-in email summary. Each run is recorded in the job_runs table, and only one copy of a job runs at a time across ALL server instances (a database lock),
 *     so running several instances is safe. Admins can see and run them from Admin -> Settings -> Jobs. Skipped when NODE_ENV=test.
 *   - EMAIL WORKER: startOutboxWorker() (lib/outbox.ts) sends queued emails (receipts, the weekly summary) every 30 seconds and retries failures with growing waits. Two instances never send
 *     the same email (row locking). Skipped when NODE_ENV=test.
 *   - ERROR TRACKING: unhandled promise rejections and uncaught exceptions are recorded (scrubbed) in the error tracker (lib/error-capture.ts) in addition to the log.
 *   - STARTUP SUMMARY: the log lists which optional features are switched on (photos, AI, email, push, admin 2FA), so a missing key is obvious.
 *   - GRACEFUL SHUTDOWN: stops accepting connections, waits for requests to finish (max 10 s), closes the database pool, then exits.
 *
 * AI NOTE: Do not run migrations automatically here. Use "npm run migrate" (or migrate:prod) as a deliberate deployment step.
 */
import http from "node:http";
import { aiConfigured, cloudinaryEnabled, env, logger } from "./config/config";
import { closePool } from "./db/database";
import { createApp } from "./app";
import { JOBS } from "./jobs/jobs";
import { startJobs, stopJobs } from "./jobs/runner";
import { captureProcessError } from "./lib/error-capture";
import { startOutboxWorker, stopOutboxWorker } from "./lib/outbox";
import { runMaintenance } from "./modules/admin/admin";

const app = createApp();
const server = http.createServer(app);

// Defences against slow-request (Slowloris-style) attacks.
server.requestTimeout = 30_000;
server.headersTimeout = 35_000;
server.keepAliveTimeout = 61_000;

server.listen(env.PORT, () => {
  logger.info(
    {
      port: env.PORT,
      env: env.NODE_ENV,
      features: {
        photos: cloudinaryEnabled,
        ai: aiConfigured,
        email: env.EMAIL_PROVIDER,
        push: env.EXPO_PUSH_ENABLED,
        adminTwoFactor: env.ADMIN_REQUIRE_2FA,
      },
    },
    "E Marks the Spot server is listening",
  );
});

/* ---------------- scheduled maintenance ---------------- */

let maintenanceRunning = false;
async function maintenanceTick(): Promise<void> {
  if (maintenanceRunning) return;
  maintenanceRunning = true;
  try {
    await runMaintenance();
  } catch (err) {
    logger.error({ err }, "Maintenance run failed");
  } finally {
    maintenanceRunning = false;
  }
}

let firstRun: NodeJS.Timeout | null = null;
let hourly: NodeJS.Timeout | null = null;
if (env.NODE_ENV !== "test") {
  firstRun = setTimeout(() => void maintenanceTick(), 60_000);
  hourly = setInterval(() => void maintenanceTick(), 60 * 60 * 1000);
  firstRun.unref();
  hourly.unref();
  startJobs(JOBS);
  startOutboxWorker();
}

/* ---------------- graceful shutdown ---------------- */

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Shutting down gracefully");
  if (firstRun) clearTimeout(firstRun);
  if (hourly) clearInterval(hourly);
  stopJobs();
  stopOutboxWorker();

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
  void captureProcessError(reason);
});
process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "Uncaught exception - exiting");
  // Give the error tracker a moment to write the row before the process exits.
  void captureProcessError(err).finally(() => setTimeout(() => process.exit(1), 300));
});

// File: server/src/server.ts
// End of file