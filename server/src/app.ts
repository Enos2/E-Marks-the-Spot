/**
 * File: server/src/app.ts
 * Purpose: Builds the Express application for E Marks the Spot: security layer, body parsing, request logging,
 *          health check, module routes, 404 and error handling. Contains NO listen() call (see server.ts).
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: ORDER MATTERS. applySecurity() must stay first, errorHandler last, notFoundHandler just before it.
 *          New feature modules are mounted ONLY in the "MODULE MOUNT POINTS" block below, under /api/v1/<name>.
 *          Keep the JSON body limit small; uploads must go through a dedicated upload route/service, not express.json.
 */
import express, { type Application, type RequestHandler } from "express";
import cookieParser from "cookie-parser";
import { logger } from "./config/config";
import { pingDatabase } from "./db/database";
import {
  applySecurity,
  asyncHandler,
  errorHandler,
  globalLimiter,
  notFoundHandler,
} from "./middleware/security-middleware";
import { authRouter } from "./modules/auth/auth";

const requestLogger: RequestHandler = (req, res, next) => {
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    // req.path excludes the query string on purpose: query strings can carry sensitive values.
    logger.info(
      { requestId: req.requestId, method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms), userId: req.auth?.userId },
      "request",
    );
  });
  next();
};

export function createApp(): Application {
  const app = express();

  applySecurity(app);
  app.use(globalLimiter);
  app.use(express.json({ limit: "100kb", strict: true }));
  app.use(cookieParser());
  app.use(requestLogger);

  app.get(
    "/health",
    asyncHandler(async (_req, res) => {
      const database = await pingDatabase();
      res.status(database ? 200 : 503).json({ status: database ? "ok" : "degraded", database });
    }),
  );

  // ---------------------------------------------------------------------
  // MODULE MOUNT POINTS - add new routers here, one line each.
  // Planned: marks, media, social (likes/comments/reshares/follows), hunts, chat, help (I'm lost), admin, ai, recommendations
  // ---------------------------------------------------------------------
  app.use("/api/v1/auth", authRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

// File: server/src/app.ts
// End of file