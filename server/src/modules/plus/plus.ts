/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/plus/plus.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The features that come with a Plus membership. Mounted at /api/v1/plus.
 *
 * DETAILED EXPLANATION:
 *   GET /insights?days=60|90   (Plus only) the same creator insights as /api/v1/insights/overview, for 60 or 90 days (free members are limited to 7, 14 and 30 days there). Counts about the
 *                              member's OWN marks only, never names. The website turns the daily series into a downloadable CSV file in the browser.
 *   Members without Plus get 403 with the code "plus_required" (the website then shows the offer). Nothing about safety or privacy is behind Plus.
 *
 * CONNECTS TO: lib/entitlements.ts (requirePlus), modules/insights/insights.ts (buildOverview).
 *
 * AI NOTE: Add a Plus feature by adding a route here behind requirePlus, then list it in PERKS (payments/plans.ts).
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { requirePlus } from "../../lib/entitlements";
import { asyncHandler, requireAuth, validate } from "../../middleware/security-middleware";
import { buildOverview } from "../insights/insights";

export const plusRouter = Router();

const getQuery = <T>(req: Request): T => req.query as unknown as T;

const daysQuery = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => [60, 90].includes(value), "days must be 60 or 90")
    .default(90),
});

plusRouter.get(
  "/insights",
  requireAuth,
  requirePlus,
  validate(daysQuery, "query"),
  asyncHandler(async (req, res) => {
    const { days } = getQuery<z.infer<typeof daysQuery>>(req);
    res.json(await buildOverview(req.auth!.userId, days));
  }),
);

// File: server/src/modules/plus/plus.ts
// End of file