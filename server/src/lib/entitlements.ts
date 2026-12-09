/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/entitlements.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Answers "what is this member allowed to do?" for the paid Plus membership, in one place.
 *
 * DETAILED EXPLANATION:
 *   getEntitlements(userId) returns {plus, plusUntil, insightsMaxDays, csvExport, collectionsMax, collectionMarksMax}. A member has Plus when their memberships row ends in the future.
 *   The answer is cached in memory for 30 seconds per member (invalidateEntitlements() clears it right after a payment is credited).
 *   WHAT IS APPLIED TODAY: insightsMaxDays (Plus 90, free 30) and csvExport are enforced by modules/plus/plus.ts. collectionsMax and collectionMarksMax are DEFINED here for the future but NOT yet
 *   enforced by modules/collections/collections.ts (it still uses 50 and 500 for everyone), so the app does not advertise them. SAFETY AND PRIVACY FEATURES ARE NEVER ENTITLEMENTS:
 *   the help button, hidden locations, blocking, reporting and data download are free for everyone, always.
 *   requirePlus is an Express middleware that answers 403 "plus_required" to members without Plus.
 *
 * CONNECTS TO: db table memberships (migration 010), modules/plus/plus.ts, payments/service.ts.
 *
 * AI NOTE: Never put a safety or privacy feature behind Plus. When a perk is truly enforced somewhere, add it to PERKS in payments/plans.ts.
 */
import type { RequestHandler } from "express";
import { query } from "../db/database";
import { HttpError } from "../middleware/security-middleware";

export interface Entitlements {
  plus: boolean;
  plusUntil: Date | null;
  insightsMaxDays: number;
  csvExport: boolean;
  collectionsMax: number;
  collectionMarksMax: number;
}

export const FREE_LIMITS = { insightsMaxDays: 30, csvExport: false, collectionsMax: 50, collectionMarksMax: 500 } as const;
export const PLUS_LIMITS = { insightsMaxDays: 90, csvExport: true, collectionsMax: 200, collectionMarksMax: 2000 } as const;

const TTL_MS = 30_000;
const cache = new Map<string, { at: number; value: Entitlements }>();

export function entitlementsFor(plusUntil: Date | null, now: Date = new Date()): Entitlements {
  const plus = plusUntil !== null && plusUntil.getTime() > now.getTime();
  return { plus, plusUntil: plus ? plusUntil : null, ...(plus ? PLUS_LIMITS : FREE_LIMITS) };
}

export async function getEntitlements(userId: string): Promise<Entitlements> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const result = await query<{ current_period_end: Date }>("SELECT current_period_end FROM memberships WHERE user_id = $1", [userId]);
  const row = result.rows[0];
  const value = entitlementsFor(row ? new Date(row.current_period_end) : null);
  cache.set(userId, { at: Date.now(), value });
  if (cache.size > 5000) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return value;
}

export function invalidateEntitlements(userId: string): void {
  cache.delete(userId);
}

/** Express middleware: only members with Plus may continue. Put it after requireAuth. */
export const requirePlus: RequestHandler = (req, _res, next) => {
  const userId = req.auth?.userId;
  if (!userId) return next(new HttpError(401, "Please sign in.", "unauthorized"));
  getEntitlements(userId)
    .then((entitlements) => (entitlements.plus ? next() : next(new HttpError(403, "This is part of E Marks the Spot Plus.", "plus_required"))))
    .catch(next);
};

// File: server/src/lib/entitlements.ts
// End of file