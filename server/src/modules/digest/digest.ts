/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/digest/digest.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The routes behind "Settings -> Email summary": turn the weekly summary on or off, send yourself a sample, and unsubscribe from the link in the email. Mounted at /api/v1/digest.
 *
 * DETAILED EXPLANATION:
 *   GET  /            * {enabled, lastSentAt, emailVerified}.
 *   PUT  /            * {enabled: boolean}. Turning it ON requires a verified email address (otherwise 400, because the emails would not be sent anyway). It is OFF by default (opt-in).
 *   POST /test        * sends the summary to the member's own verified email right now, even when there is nothing to report (so they can check that email works). Max 3 per day per member.
 *   POST /unsubscribe   {token} (NO sign-in needed). The token comes from the link in every email and is checked with a signature (see jobs/digest.ts); a good token switches the summary off.
 *                       A bad token answers 400 "This link is not valid". The answer never reveals whether an account exists.
 *   The website page /unsubscribe asks for a button click before calling this, so email scanners that open links do not unsubscribe anybody by accident.
 *
 * CONNECTS TO: jobs/digest.ts, db table digest_subscriptions (migration 009), config (FIELD_ENCRYPTION_KEY signs the token).
 *
 * AI NOTE: Never send a summary to an unverified address. Keep the opt-in default.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { env } from "../../config/config";
import { query } from "../../db/database";
import { HttpError, asyncHandler, requireAuth, validate, writeLimiter } from "../../middleware/security-middleware";
import { sendTestDigest, verifyUnsubscribeToken } from "../../jobs/digest";

export const digestRouter = Router();

const getBody = <T>(req: Request): T => req.body as unknown as T;

const setSchema = z.object({ enabled: z.boolean() }).strict();
const unsubscribeSchema = z.object({ token: z.string().min(40).max(200) }).strict();

const testSends = new Map<string, number[]>();
const DAY_MS = 86_400_000;

digestRouter.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const result = await query<{ enabled: boolean | null; last_sent_at: Date | null; email_verified_at: Date | null }>(
      `SELECT s.enabled, s.last_sent_at, u.email_verified_at
         FROM users u LEFT JOIN digest_subscriptions s ON s.user_id = u.id WHERE u.id = $1`,
      [me],
    );
    const row = result.rows[0];
    res.json({ enabled: row?.enabled ?? false, lastSentAt: row?.last_sent_at ?? null, emailVerified: Boolean(row?.email_verified_at) });
  }),
);

digestRouter.put(
  "/",
  requireAuth,
  writeLimiter,
  validate(setSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { enabled } = getBody<z.infer<typeof setSchema>>(req);
    if (enabled) {
      const verified = await query("SELECT 1 FROM users WHERE id = $1 AND email_verified_at IS NOT NULL", [me]);
      if (!verified.rowCount) throw new HttpError(400, "Please verify your email address first.", "email_not_verified");
    }
    await query(
      `INSERT INTO digest_subscriptions (user_id, enabled) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled`,
      [me, enabled],
    );
    res.json({ enabled });
  }),
);

digestRouter.post(
  "/test",
  requireAuth,
  writeLimiter,
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const now = Date.now();
    const recent = (testSends.get(me) ?? []).filter((t) => now - t < DAY_MS);
    if (recent.length >= 3) throw new HttpError(429, "You can send yourself 3 samples a day. Try again tomorrow.", "rate_limited");
    const result = await sendTestDigest(me);
    if (result === "unverified") throw new HttpError(400, "Please verify your email address first.", "email_not_verified");
    testSends.set(me, [...recent, now]);
    res.json({ sent: true });
  }),
);

digestRouter.post(
  "/unsubscribe",
  writeLimiter,
  validate(unsubscribeSchema),
  asyncHandler(async (req, res) => {
    const { token } = getBody<z.infer<typeof unsubscribeSchema>>(req);
    const userId = verifyUnsubscribeToken(token, env.FIELD_ENCRYPTION_KEY);
    if (!userId) throw new HttpError(400, "This link is not valid.", "invalid_token");
    await query("UPDATE digest_subscriptions SET enabled = FALSE WHERE user_id = $1", [userId]);
    res.json({ unsubscribed: true });
  }),
);

// File: server/src/modules/digest/digest.ts
// End of file