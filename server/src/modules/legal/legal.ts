/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/legal/legal.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Records which version of the Terms of Use and the Privacy Policy each member accepted, and tells the app when a member must accept a new version. Mounted at /api/v1/legal.
 *
 * DETAILED EXPLANATION:
 *   TERMS_VERSION is the CURRENT version (a date). Change it ONLY when the legal texts change in a way members should accept again (a new data practice, a new fee, new rules); the app then shows
 *   a "We updated our Terms" window to every signed-in member until they accept. Small corrections (typos) do not need a new version.
 *   GET  /version  public: {version}.
 *   GET  /status * {currentVersion, accepted, acceptedAt} for the signed-in member.
 *   POST /accept * body {version?}: records acceptance of the CURRENT version (once; repeating changes nothing). If a version is sent and it is not the current one, the answer is 409 (the texts changed
 *                  while the member was reading: they must reload). Nothing else is stored: no address (IP), no device.
 *   The website also calls POST /accept right after sign-up (the tick box on the register page).
 *
 * CONNECTS TO: db table terms_acceptances (migration 015), web components/ConsentBanner.tsx and pages/register.page.tsx.
 *
 * AI NOTE: Keep web/src/lib/legal-content.ts and this version in step: bump TERMS_VERSION when the meaning of the texts changes.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import { HttpError, asyncHandler, requireAuth, validate, writeLimiter } from "../../middleware/security-middleware";

export const legalRouter = Router();

/** The current version of the Terms and Privacy Policy. Bump it to make every member accept again. */
export const TERMS_VERSION = "2026-12-17";

const getBody = <T>(req: Request): T => req.body as unknown as T;
const acceptBody = z.object({ version: z.string().max(40).optional() }).strict();

export async function acceptanceStatus(userId: string): Promise<{ currentVersion: string; accepted: boolean; acceptedAt: string | null }> {
  const result = await query<{ accepted_at: Date }>("SELECT accepted_at FROM terms_acceptances WHERE user_id = $1 AND version = $2", [userId, TERMS_VERSION]);
  const row = result.rows[0];
  return { currentVersion: TERMS_VERSION, accepted: Boolean(row), acceptedAt: row ? new Date(row.accepted_at).toISOString() : null };
}

export async function recordAcceptance(userId: string, version?: string): Promise<void> {
  if (version !== undefined && version !== TERMS_VERSION) throw new HttpError(409, "The Terms were updated. Please reload the page and read them again.", "terms_changed");
  await query("INSERT INTO terms_acceptances (user_id, version) VALUES ($1, $2) ON CONFLICT (user_id, version) DO NOTHING", [userId, TERMS_VERSION]);
}

legalRouter.get(
  "/version",
  asyncHandler(async (_req, res) => {
    res.json({ version: TERMS_VERSION });
  }),
);

legalRouter.get(
  "/status",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await acceptanceStatus(req.auth!.userId));
  }),
);

legalRouter.post(
  "/accept",
  requireAuth,
  writeLimiter,
  validate(acceptBody),
  asyncHandler(async (req, res) => {
    await recordAcceptance(req.auth!.userId, getBody<z.infer<typeof acceptBody>>(req).version);
    res.json(await acceptanceStatus(req.auth!.userId));
  }),
);

// File: server/src/modules/legal/legal.ts
// End of file