/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/admin/admin-business.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The moderators' tools for Places: review new listings, set the listing period, feature, extend, suspend, and approve sponsored hunts. Mounted at /api/v1/admin/business (before the general admin router).
 *
 * DETAILED EXPLANATION:
 *   Every route needs a signed-in admin role with the permission "content.moderate" (router-level guard).
 *   GET  /                      listings, oldest first (?status=pending|approved|rejected|suspended|all, default pending). Each shows the owner's username (moderators only), the details, the status,
 *                               the listing period, the payment reference note, and how many OPEN reports it has.
 *   POST /:id/review            one decision per call:
 *                                 approve   {months 1-24, featured?, paymentReference?}  status becomes approved and the listing period is extended from the later of now and the current end
 *                                 reject    {reason}                the owner is told why and can edit and resubmit
 *                                 suspend   {reason}                hides the listing, closes its open reports as resolved, tells the owner
 *                                 reinstate                         a suspended listing becomes approved again (listing period unchanged)
 *                                 extend    {months, paymentReference?}  a renewal for an approved listing
 *                                 feature   {featured}              puts the listing first in the directory (always shown with a "Featured" label)
 *                                 dismiss_reports                   closes the open reports as dismissed
 *                               Every decision is written to the audit log (admin.business_reviewed); the owner gets a notification for approve, reject, suspend and reinstate.
 *   GET  /sponsorships          sponsor-label requests waiting for review.   POST /sponsorships/:huntId/review {decision: approve|reject}   (audited).
 *
 * CONNECTS TO: lib/business-rules.ts, payments/plans.ts (extendPeriod), lib/notify.ts, db tables businesses, hunt_sponsorships, reports (migration 012), middleware (requireAdmin, requirePermission, recordAudit).
 *
 * AI NOTE: Keep the router-level guard. A reason is required for reject and suspend and is shown to the owner. Never reveal the owner's email.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import { notifyUser } from "../../lib/notify";
import { HttpError, asyncHandler, recordAudit, requireAdmin, requireAuth, requirePermission, validate, writeLimiter } from "../../middleware/security-middleware";
import { extendPeriod } from "../../payments/plans";

export const adminBusinessRouter = Router();

adminBusinessRouter.use(requireAuth, requireAdmin, requirePermission("content.moderate"));

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;
const getBody = <T>(req: Request): T => req.body as unknown as T;

const listQuery = z.object({ status: z.enum(["pending", "approved", "rejected", "suspended", "all"]).default("pending") });
const idParams = z.object({ id: z.string().uuid() });
const huntParams = z.object({ huntId: z.string().uuid() });

const reviewSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approve"), months: z.number().int().min(1).max(24), featured: z.boolean().optional(), paymentReference: z.string().trim().max(60).optional() }).strict(),
  z.object({ decision: z.literal("reject"), reason: z.string().trim().min(3).max(300) }).strict(),
  z.object({ decision: z.literal("suspend"), reason: z.string().trim().min(3).max(300) }).strict(),
  z.object({ decision: z.literal("reinstate") }).strict(),
  z.object({ decision: z.literal("extend"), months: z.number().int().min(1).max(24), paymentReference: z.string().trim().max(60).optional() }).strict(),
  z.object({ decision: z.literal("feature"), featured: z.boolean() }).strict(),
  z.object({ decision: z.literal("dismiss_reports") }).strict(),
]);
const sponsorReviewSchema = z.object({ decision: z.enum(["approve", "reject"]) }).strict();

interface Row {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  address_text: string | null;
  lat: number;
  lng: number;
  phone: string | null;
  website: string | null;
  opening_hours: string | null;
  status: string;
  review_note: string | null;
  listed_until: Date | null;
  featured: boolean;
  payment_reference: string | null;
  created_at: Date;
  owner_id: string;
  owner_username: string;
  open_reports: number;
}

const SELECT = `SELECT b.id, b.slug, b.name, b.category, b.description, b.address_text, ST_Y(b.location::geometry) AS lat, ST_X(b.location::geometry) AS lng,
    b.phone, b.website, b.opening_hours, b.status, b.review_note, b.listed_until, b.featured, b.payment_reference, b.created_at, b.owner_id,
    u.username::text AS owner_username,
    (SELECT count(*)::int FROM reports r WHERE r.target_type = 'business' AND r.target_id = b.id AND r.status = 'open') AS open_reports
  FROM businesses b JOIN users u ON u.id = b.owner_id`;

const dateText = (value: Date): string => value.toISOString().slice(0, 10);

adminBusinessRouter.get(
  "/",
  validate(listQuery, "query"),
  asyncHandler(async (req, res) => {
    const { status } = getQuery<z.infer<typeof listQuery>>(req);
    const result = await query<Row>(`${SELECT} WHERE ($1::text = 'all' OR b.status = $1) ORDER BY open_reports DESC, b.created_at ASC LIMIT 50`, [status]);
    res.json({
      items: result.rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        category: r.category,
        description: r.description,
        addressText: r.address_text,
        lat: r.lat,
        lng: r.lng,
        phone: r.phone,
        website: r.website,
        openingHours: r.opening_hours,
        status: r.status,
        reviewNote: r.review_note,
        listedUntil: r.listed_until ? new Date(r.listed_until).toISOString() : null,
        featured: r.featured,
        paymentReference: r.payment_reference,
        createdAt: new Date(r.created_at).toISOString(),
        ownerUsername: r.owner_username,
        openReports: r.open_reports,
      })),
    });
  }),
);

adminBusinessRouter.post(
  "/:id/review",
  writeLimiter,
  validate(idParams, "params"),
  validate(reviewSchema),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const body = getBody<z.infer<typeof reviewSchema>>(req);
    const me = req.auth!.userId;

    const found = await query<Row>(`${SELECT} WHERE b.id = $1::uuid`, [id]);
    const row = found.rows[0];
    if (!row) throw new HttpError(404, "Listing not found.", "not_found");

    const closeReports = async (status: "resolved" | "dismissed"): Promise<void> => {
      await query("UPDATE reports SET status = $2, handled_by = $3, handled_at = now() WHERE target_type = 'business' AND target_id = $1::uuid AND status = 'open'", [id, status, me]);
    };
    const tell = async (type: string, title: string, text: string): Promise<void> => {
      await notifyUser(row.owner_id, { type, title, body: text, data: { slug: row.slug }, push: false });
    };

    if (body.decision === "approve") {
      const until = extendPeriod(row.listed_until ? new Date(row.listed_until) : null, new Date(), body.months);
      await query(
        `UPDATE businesses SET status = 'approved', review_note = NULL, approved_at = COALESCE(approved_at, now()), listed_until = $2,
                featured = COALESCE($3, featured), payment_reference = COALESCE($4, payment_reference) WHERE id = $1::uuid`,
        [id, until.toISOString(), body.featured ?? null, body.paymentReference || null],
      );
      await tell("system.business", "Your place is listed", `"${row.name}" is now listed in Places until ${dateText(until)}.`);
    } else if (body.decision === "reject") {
      await query("UPDATE businesses SET status = 'rejected', review_note = $2 WHERE id = $1::uuid", [id, body.reason]);
      await tell("moderation.business", "Your listing needs changes", `"${row.name}" was not approved: ${body.reason} You can edit it and submit it again.`);
    } else if (body.decision === "suspend") {
      await query("UPDATE businesses SET status = 'suspended', review_note = $2 WHERE id = $1::uuid", [id, body.reason]);
      await closeReports("resolved");
      await tell("moderation.business", "Your listing was suspended", `"${row.name}" was suspended: ${body.reason} Please contact the team.`);
    } else if (body.decision === "reinstate") {
      if (row.status !== "suspended") throw new HttpError(400, "Only a suspended listing can be reinstated.", "bad_request");
      await query("UPDATE businesses SET status = 'approved', review_note = NULL WHERE id = $1::uuid", [id]);
      await tell("system.business", "Your listing is back", `"${row.name}" is listed again.`);
    } else if (body.decision === "extend") {
      if (row.status !== "approved") throw new HttpError(400, "Only an approved listing can be extended.", "bad_request");
      const until = extendPeriod(row.listed_until ? new Date(row.listed_until) : null, new Date(), body.months);
      await query("UPDATE businesses SET listed_until = $2, payment_reference = COALESCE($3, payment_reference) WHERE id = $1::uuid", [id, until.toISOString(), body.paymentReference || null]);
    } else if (body.decision === "feature") {
      await query("UPDATE businesses SET featured = $2 WHERE id = $1::uuid", [id, body.featured]);
    } else {
      await closeReports("dismissed");
    }

    await recordAudit(req, { action: "admin.business_reviewed", targetType: "business", targetId: id, metadata: { decision: body.decision, name: row.name } });
    const fresh = await query<Row>(`${SELECT} WHERE b.id = $1::uuid`, [id]);
    const after = fresh.rows[0]!;
    res.json({ status: after.status, listedUntil: after.listed_until ? new Date(after.listed_until).toISOString() : null, featured: after.featured, openReports: after.open_reports });
  }),
);

adminBusinessRouter.get(
  "/sponsorships",
  asyncHandler(async (_req, res) => {
    const result = await query<{ hunt_id: string; title: string; message: string | null; business_name: string; owner_username: string; created_at: Date }>(
      `SELECT s.hunt_id, h.title, s.message, b.name AS business_name, u.username::text AS owner_username, s.created_at
         FROM hunt_sponsorships s JOIN hunts h ON h.id = s.hunt_id JOIN businesses b ON b.id = s.business_id JOIN users u ON u.id = b.owner_id
        WHERE s.status = 'pending' AND h.deleted_at IS NULL ORDER BY s.created_at ASC LIMIT 50`,
    );
    res.json({
      items: result.rows.map((r) => ({ huntId: r.hunt_id, huntTitle: r.title, message: r.message, businessName: r.business_name, ownerUsername: r.owner_username, createdAt: new Date(r.created_at).toISOString() })),
    });
  }),
);

adminBusinessRouter.post(
  "/sponsorships/:huntId/review",
  writeLimiter,
  validate(huntParams, "params"),
  validate(sponsorReviewSchema),
  asyncHandler(async (req, res) => {
    const { huntId } = getParams<z.infer<typeof huntParams>>(req);
    const { decision } = getBody<z.infer<typeof sponsorReviewSchema>>(req);
    const status = decision === "approve" ? "approved" : "rejected";
    const updated = await query<{ owner_id: string; name: string; title: string }>(
      `UPDATE hunt_sponsorships s SET status = $2, reviewed_at = now()
         FROM businesses b, hunts h
        WHERE s.hunt_id = $1::uuid AND s.status = 'pending' AND b.id = s.business_id AND h.id = s.hunt_id
        RETURNING b.owner_id, b.name, h.title`,
      [huntId, status],
    );
    const row = updated.rows[0];
    if (!row) throw new HttpError(404, "No pending sponsor request found for that hunt.", "not_found");
    await notifyUser(row.owner_id, {
      type: decision === "approve" ? "system.business" : "moderation.business",
      title: decision === "approve" ? "Sponsor label approved" : "Sponsor label not approved",
      body: decision === "approve" ? `"${row.title}" now shows "Sponsored by ${row.name}".` : `The sponsor label for "${row.title}" was not approved.`,
      data: {},
      push: false,
    });
    await recordAudit(req, { action: "admin.sponsorship_reviewed", targetType: "hunt", targetId: huntId, metadata: { decision } });
    res.json({ status });
  }),
);

// File: server/src/modules/admin/admin-business.ts
// End of file