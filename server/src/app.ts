/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/app.ts
 * STATUS: UPDATED FILE - mounts /api/v1/client-errors (crash reports from the website).
 *
 * PURPOSE:
 *   Builds the Express application for E Marks the Spot: security layer, body parsing, request logging, health check, all module routes,
 *   404 handling and error handling. Contains NO listen() call (see server.ts).
 *
 * DETAILED EXPLANATION:
 *   ORDER MATTERS (top to bottom):
 *     1. applySecurity()     request ids, helmet security headers, CORS allow-list, origin guard
 *     2. globalLimiter       rate limit per IP for everything
 *     3. JSON parsing        /api/v1/marks accepts up to 1 MB (a recorded trail can hold thousands of points); everything else 100 KB.
 *                            The 1 MB parser is registered FIRST for that path; once a body is parsed the 100 KB parser skips it.
 *     4. cookies, request logging (path only, never query strings; the secret in the M-Pesa callback path is replaced by [redacted]), /health
 *     5. the invite gate for POST /api/v1/auth/register (only when BETA_INVITE_REQUIRED=true), then the module routers (below), then notFoundHandler, errorCapture and errorHandler LAST.
 *   ROUTE MAP (all under /api/v1):
 *     /auth, /users, /marks, /media, /social, /collections, /preferences, /feed, /insights, /suggest, /digest, /payments, /plus, /business, /business-images, /hunts, /help, /ai, /recommendations, /meta  (see FEATURE_NOTES.md)
 *     /legal, /invites, /support, /my-data, /onboarding   closed beta and member care (see RECENT_ADDITIONS.md)
 *     /client-errors   crash reports from the website (public, rate limited, personal data removed)
 *     /admin/jobs, /admin/payments, /admin/ops, /admin/business, /admin/business-images, /admin/invites, /admin/support, /admin/beta   admin tools; ALL mounted BEFORE /admin so the more specific path matches first
 *     /admin      ranked admin tools (every route needs an admin role and a permission)
 *   GET /health and GET /api/v1 are public and reveal nothing sensitive.
 *
 * CONNECTS TO: every module router, middleware/security-middleware.ts, config/config.ts, lib/error-capture.ts.
 *
 * AI NOTE: Keep applySecurity() first and errorHandler last (errorCapture just before it). New modules are mounted ONLY in the ROUTE MOUNTS block. The 1 MB limit is
 *          deliberately limited to /api/v1/marks; do not raise the global limit. Uploads of files never go through this server (Cloudinary).
 *          Every /admin/<name> router must stay before /admin. Keep the callback-secret redaction in requestLogger. betaGate must stay BEFORE the auth router and AFTER cookieParser and the JSON parser.
 */
import express, { type Application, type RequestHandler } from "express";
import cookieParser from "cookie-parser";
import { logger } from "./config/config";
import { pingDatabase } from "./db/database";
import { errorCapture } from "./lib/error-capture";
import {
  applySecurity,
  asyncHandler,
  errorHandler,
  globalLimiter,
  notFoundHandler,
} from "./middleware/security-middleware";
import { adminRouter, publicMetaRouter } from "./modules/admin/admin";
import { adminBusinessRouter } from "./modules/admin/admin-business";
import { adminJobsRouter } from "./modules/admin/admin-jobs";
import { adminOpsRouter } from "./modules/admin/admin-ops";
import { adminPaymentsRouter } from "./modules/admin/admin-payments";
import { aiRouter } from "./modules/ai/ai";
import { authRouter } from "./modules/auth/auth";
import { businessRouter } from "./modules/business/business";
import { adminBusinessImagesRouter, businessImagesRouter } from "./modules/business/business-images";
import { clientErrorsRouter } from "./modules/client-errors/client-errors";
import { collectionsRouter } from "./modules/collections/collections";
import { digestRouter } from "./modules/digest/digest";
import { feedRouter } from "./modules/feed/feed";
import { helpRouter } from "./modules/help/help";
import { huntsRouter } from "./modules/hunts/hunts";
import { insightsRouter } from "./modules/insights/insights";
import { adminInvitesRouter, betaGate, invitesRouter } from "./modules/invites/invites";
import { legalRouter } from "./modules/legal/legal";
import { marksRouter } from "./modules/marks/marks";
import { mediaRouter } from "./modules/media/media";
import { myDataRouter } from "./modules/mydata/mydata";
import { adminBetaRouter, onboardingRouter } from "./modules/onboarding/onboarding";
import { paymentsRouter } from "./modules/payments/payments";
import { plusRouter } from "./modules/plus/plus";
import { preferencesRouter } from "./modules/preferences/preferences";
import { recommendationsRouter } from "./modules/recommendations/recommendations";
import { socialRouter } from "./modules/social/social";
import { adminSupportRouter, supportRouter } from "./modules/support/support";
import { suggestRouter } from "./modules/suggest/suggest";
import { usersRouter } from "./modules/users/users";

/** Hides the secret part of the M-Pesa callback address before it is written to the log. */
const redactPath = (path: string): string => path.replace(/(\/payments\/mpesa\/callback\/)[^/]+/, "$1[redacted]");

const requestLogger: RequestHandler = (req, res, next) => {
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    // req.path excludes the query string on purpose: query strings can carry sensitive values (the feed receives a rough location there, search receives typed words,
    // the one-click unsubscribe address carries a token).
    logger.info(
      { requestId: req.requestId, method: req.method, path: redactPath(req.path), status: res.statusCode, ms: Math.round(ms), userId: req.auth?.userId },
      "request",
    );
  });
  next();
};

export function createApp(): Application {
  const app = express();

  applySecurity(app);
  app.use(globalLimiter);

  // Bigger JSON limit ONLY for marks (footstep trails). Registered before the general parser, which then skips already-parsed bodies.
  app.use("/api/v1/marks", express.json({ limit: "1mb", strict: true }));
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

  app.get("/api/v1", (_req, res) => {
    res.json({ name: "E Marks the Spot API", version: "1.0.0", status: "ok" });
  });

  // ---------------------------------------------------------------------
  // ROUTE MOUNTS - add new routers here, one line each.
  // ---------------------------------------------------------------------
  app.post("/api/v1/auth/register", betaGate); // invite-only sign-up (only active when BETA_INVITE_REQUIRED=true); must stay before the auth router
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/users", usersRouter);
  app.use("/api/v1/marks", marksRouter);
  app.use("/api/v1/media", mediaRouter);
  app.use("/api/v1/social", socialRouter);
  app.use("/api/v1/collections", collectionsRouter);
  app.use("/api/v1/preferences", preferencesRouter);
  app.use("/api/v1/feed", feedRouter);
  app.use("/api/v1/insights", insightsRouter);
  app.use("/api/v1/suggest", suggestRouter);
  app.use("/api/v1/digest", digestRouter);
  app.use("/api/v1/payments", paymentsRouter);
  app.use("/api/v1/plus", plusRouter);
  app.use("/api/v1/business", businessRouter);
  app.use("/api/v1/business-images", businessImagesRouter);
  app.use("/api/v1/legal", legalRouter);
  app.use("/api/v1/invites", invitesRouter);
  app.use("/api/v1/support", supportRouter);
  app.use("/api/v1/my-data", myDataRouter);
  app.use("/api/v1/onboarding", onboardingRouter);
  app.use("/api/v1/client-errors", clientErrorsRouter);
  app.use("/api/v1/hunts", huntsRouter);
  app.use("/api/v1/help", helpRouter);
  app.use("/api/v1/ai", aiRouter);
  app.use("/api/v1/recommendations", recommendationsRouter);
  app.use("/api/v1/admin/jobs", adminJobsRouter); // must stay before /api/v1/admin
  app.use("/api/v1/admin/payments", adminPaymentsRouter); // must stay before /api/v1/admin
  app.use("/api/v1/admin/ops", adminOpsRouter); // must stay before /api/v1/admin
  app.use("/api/v1/admin/business", adminBusinessRouter); // must stay before /api/v1/admin
  app.use("/api/v1/admin/business-images", adminBusinessImagesRouter); // must stay before /api/v1/admin
  app.use("/api/v1/admin/invites", adminInvitesRouter); // must stay before /api/v1/admin
  app.use("/api/v1/admin/support", adminSupportRouter); // must stay before /api/v1/admin
  app.use("/api/v1/admin/beta", adminBetaRouter); // must stay before /api/v1/admin
  app.use("/api/v1/admin", adminRouter);
  app.use("/api/v1/meta", publicMetaRouter);

  app.use(notFoundHandler);
  app.use(errorCapture);
  app.use(errorHandler);
  return app;
}

// File: server/src/app.ts
// End of file