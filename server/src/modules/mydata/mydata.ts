/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/mydata/mydata.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   "My data": one download with everything the NEWER features store about the signed-in member, so the right to see your own data is met. Mounted at /api/v1/my-data.
 *
 * DETAILED EXPLANATION:
 *   GET /  (signed in; at most 5 downloads per hour per member) returns a JSON document with: the Terms versions accepted and when; the member's business listings and their pictures; their
 *   payments (plan, amount, status, M-Pesa receipt number, last 4 digits of the phone, dates) and Plus membership; the weekly summary setting; the feed interests (picked and learned) and the
 *   "show less" choices; their support messages (their own and the team's replies); their collections with the ids of the marks in them; and the invite code they used, if any.
 *   It never contains anything about other members. The profile, marks, comments and the rest of the older data come from the existing "Download my data" in Settings; this document says so.
 *
 * CONNECTS TO: db tables listed above; web pages/my-data.page.tsx.
 *
 * AI NOTE: When a new feature stores personal data, add it here (and to the Privacy Policy). Every query must be scoped to the caller.
 */
import { Router } from "express";
import { query } from "../../db/database";
import { HttpError, asyncHandler, requireAuth } from "../../middleware/security-middleware";

export const myDataRouter = Router();

const downloads = new Map<string, number[]>();

export async function buildMyData(userId: string): Promise<Record<string, unknown>> {
  const [acceptances, listings, pictures, payments, membership, digest, interests, feedback, tickets, messages, collections, collectionMarks, invite] = await Promise.all([
    query("SELECT version, accepted_at FROM terms_acceptances WHERE user_id = $1 ORDER BY accepted_at", [userId]),
    query(
      `SELECT id, slug, name, category, description, address_text, phone, website, opening_hours, status, listed_until, featured, created_at,
              ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
         FROM businesses WHERE owner_id = $1 ORDER BY created_at`,
      [userId],
    ),
    query("SELECT m.business_id, m.kind, m.status, m.url, m.created_at FROM business_media m JOIN businesses b ON b.id = m.business_id WHERE b.owner_id = $1 ORDER BY m.created_at", [userId]),
    query("SELECT plan_code, amount_kes, status, mpesa_receipt, phone_last4, created_at, paid_at FROM payments WHERE user_id = $1 ORDER BY created_at", [userId]),
    query("SELECT plan, started_at, current_period_end, granted_by_admin FROM memberships WHERE user_id = $1", [userId]),
    query("SELECT enabled, last_sent_at FROM digest_subscriptions WHERE user_id = $1", [userId]),
    query("SELECT category_weights, tag_weights, explicit_categories, explicit_tags, picker_done_at, reset_at FROM user_interests WHERE user_id = $1", [userId]),
    query("SELECT kind, target_key, created_at FROM feed_feedback WHERE user_id = $1 ORDER BY created_at", [userId]),
    query("SELECT id, category, subject, status, created_at FROM support_tickets WHERE user_id = $1 ORDER BY created_at", [userId]),
    query("SELECT m.ticket_id, m.author_kind, m.body, m.created_at FROM support_messages m JOIN support_tickets t ON t.id = m.ticket_id WHERE t.user_id = $1 ORDER BY m.created_at", [userId]),
    query("SELECT id, title, visibility, created_at FROM collections WHERE owner_id = $1 ORDER BY created_at", [userId]),
    query("SELECT cm.collection_id, cm.mark_id FROM collection_marks cm JOIN collections c ON c.id = cm.collection_id WHERE c.owner_id = $1", [userId]),
    query("SELECT code, used_at FROM invite_codes WHERE used_by = $1", [userId]),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    note: "This file holds the data of the newer features. Your profile, marks, comments and other older data are in the file from Settings, Download my data.",
    termsAcceptances: acceptances.rows,
    businessListings: listings.rows,
    businessPictures: pictures.rows,
    payments: payments.rows,
    plusMembership: membership.rows[0] ?? null,
    weeklySummary: digest.rows[0] ?? null,
    feedInterests: interests.rows[0] ?? null,
    feedShowLessChoices: feedback.rows,
    supportMessages: tickets.rows.map((t: { id: string }) => ({ ...t, messages: messages.rows.filter((m: { ticket_id: string }) => m.ticket_id === t.id) })),
    collections: collections.rows.map((c: { id: string }) => ({ ...c, markIds: collectionMarks.rows.filter((m: { collection_id: string }) => m.collection_id === c.id).map((m: { mark_id: string }) => m.mark_id) })),
    inviteCodeUsed: invite.rows[0] ?? null,
  };
}

myDataRouter.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const now = Date.now();
    const recent = (downloads.get(me) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= 5) throw new HttpError(429, "You can download your data 5 times an hour. Please try again later.", "rate_limited");
    downloads.set(me, [...recent, now]);
    res.json(await buildMyData(me));
  }),
);

// File: server/src/modules/mydata/mydata.ts
// End of file