/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/business/business.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Places: the public directory of local business listings, the owner's tools to manage listings, reporting a listing, and sponsored treasure hunts. Mounted at /api/v1/business.
 *
 * DETAILED EXPLANATION:
 *   PUBLIC (no sign-in needed; a signed-in member is also fine)
 *     GET /                    the directory. Query: category, q (words from the name or description), lat + lng + radiusKm (5, 10, 25 or 50; default 25) to show places near you, limit (1-30), offset.
 *                              Only PUBLIC listings (approved and inside their listing period, owner's account active). ORDER IS PLAIN AND VISIBLE: Featured listings first (they carry a "Featured"
 *                              label), then nearest first when a location was given, otherwise A to Z. Nothing is tracked about who looks at a listing.
 *     GET /sponsored-hunts     approved "Sponsored by ..." open hunts that are active now (and whose business is still listed).
 *     GET /by-slug/:slug       one listing, including its approved sponsored hunts. A listing that is not public answers 404 (the owner sees their own through /mine).
 *     GET /hunt/:huntId        the sponsor of one hunt, or null (for the hunt page to show "Sponsored by").
 *   SIGNED IN
 *     GET  /mine               my listings with status, the moderator's note and the listing period.   GET /my-hunts   my OPEN hunts I could ask a sponsor label for.
 *     POST /                   create a listing (verified email needed, at most 3 per member). It starts as "pending": a moderator must approve it.
 *     PATCH /:id               edit my listing. Changing the name, category, description, website, phone or location of an APPROVED listing sends it back to "pending" (editing a rejected
 *                              listing resubmits it); address text and opening hours can be changed freely. A suspended listing cannot be edited.
 *     DELETE /:id              delete my listing.
 *     POST /:id/report         report a public listing {reason}. One open report per member per listing.
 *     POST /:id/sponsor-hunt   {huntId, message?}: ask for "Sponsored by <this business>" on one of MY open hunts. Needs a public listing. A moderator approves it.
 *     GET  /:id/sponsorships   the sponsor requests of my listing.   DELETE /sponsorships/:huntId   withdraw a sponsor label (only the business owner).
 *   PRIVACY AND SAFETY: a listing's location is public on purpose (the owner entered it). The owner's username and email are NEVER returned in public answers. Phone and website are shown only
 *   on a public listing. Every text is cleaned; websites must be https; phone numbers are checked.
 *
 * CONNECTS TO: lib/business-rules.ts, db tables businesses, hunt_sponsorships (migration 012), hunts, reports, modules/admin/admin-business.ts (moderation).
 *
 * AI NOTE: Keep "public" = approved AND listed_until in the future AND active owner, in every public query. Never add tracking of viewers. Keep static routes before /:id.
 */
import { randomBytes } from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import { BUSINESS_CATEGORIES, cleanLine, cleanText, needsReReview, normalizePhone, normalizeWebsite, slugify } from "../../lib/business-rules";
import { HttpError, asyncHandler, optionalAuth, requireAuth, validate, writeLimiter } from "../../middleware/security-middleware";

export const businessRouter = Router();

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;
const getBody = <T>(req: Request): T => req.body as unknown as T;

const MAX_PER_MEMBER = 3;
const escapeLike = (value: string): string => value.replace(/[\\%_]/g, "\\$&");

/* ------------------------------------------------------------------ */
/* Rows and views                                                       */
/* ------------------------------------------------------------------ */

interface BusinessRow {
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
  created_at: Date;
  distance_m?: number | null;
}

const COLUMNS = `b.id, b.slug, b.name, b.category, b.description, b.address_text, ST_Y(b.location::geometry) AS lat, ST_X(b.location::geometry) AS lng,
  b.phone, b.website, b.opening_hours, b.status, b.review_note, b.listed_until, b.featured, b.created_at`;

/** The condition for a PUBLIC listing. `b` is businesses, `u` is the owner's users row. */
const PUBLIC_SQL = "b.status = 'approved' AND b.listed_until > now() AND u.status = 'active'";

function toSummary(row: BusinessRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    description: row.description,
    addressText: row.address_text,
    lat: row.lat,
    lng: row.lng,
    featured: row.featured,
    distanceM: row.distance_m === undefined || row.distance_m === null ? null : Math.round(row.distance_m),
  };
}

function toMine(row: BusinessRow) {
  return {
    ...toSummary(row),
    phone: row.phone,
    website: row.website,
    openingHours: row.opening_hours,
    status: row.status,
    reviewNote: row.review_note,
    listedUntil: row.listed_until ? new Date(row.listed_until).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export interface SponsoredHuntView {
  huntId: string;
  title: string;
  message: string | null;
  businessName: string;
  businessSlug: string;
}

/* ------------------------------------------------------------------ */
/* Public reads (exported for the tests)                                */
/* ------------------------------------------------------------------ */

export interface DirectoryParams {
  category?: string;
  q?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  limit: number;
  offset: number;
}

export async function listDirectory(p: DirectoryParams): Promise<{ items: ReturnType<typeof toSummary>[]; hasMore: boolean }> {
  const params: unknown[] = [];
  const where: string[] = [PUBLIC_SQL];
  let distance = "NULL::float AS distance_m";
  let order = "b.featured DESC, b.name ASC, b.id";

  if (p.category) {
    params.push(p.category);
    where.push(`b.category = $${params.length}`);
  }
  if (p.q) {
    params.push(`%${escapeLike(p.q)}%`);
    where.push(`(b.name ILIKE $${params.length} OR b.description ILIKE $${params.length})`);
  }
  if (p.lat !== undefined && p.lng !== undefined) {
    params.push(p.lng, p.lat);
    const point = `ST_SetSRID(ST_MakePoint($${params.length - 1}::float8, $${params.length}::float8), 4326)::geography`;
    params.push((p.radiusKm ?? 25) * 1000);
    where.push(`ST_DWithin(b.location, ${point}, $${params.length}::float8)`);
    distance = `ST_Distance(b.location, ${point})::float AS distance_m`;
    order = "b.featured DESC, distance_m ASC, b.id";
  }
  params.push(p.limit + 1, p.offset);
  const result = await query<BusinessRow>(
    `SELECT ${COLUMNS}, ${distance} FROM businesses b JOIN users u ON u.id = b.owner_id
      WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { items: result.rows.slice(0, p.limit).map(toSummary), hasMore: result.rows.length > p.limit };
}

export async function listSponsoredHunts(limit = 20): Promise<SponsoredHuntView[]> {
  const result = await query<{ hunt_id: string; title: string; message: string | null; business_name: string; business_slug: string }>(
    `SELECT h.id AS hunt_id, h.title, s.message, b.name AS business_name, b.slug AS business_slug
       FROM hunt_sponsorships s
       JOIN hunts h ON h.id = s.hunt_id
       JOIN businesses b ON b.id = s.business_id
       JOIN users u ON u.id = b.owner_id
      WHERE s.status = 'approved' AND h.visibility = 'open' AND h.status = 'active' AND h.deleted_at IS NULL AND h.moderation_status = 'ok'
        AND ${PUBLIC_SQL}
      ORDER BY h.created_at DESC LIMIT $1`,
    [Math.min(Math.max(limit, 1), 50)],
  );
  return result.rows.map((r) => ({ huntId: r.hunt_id, title: r.title, message: r.message, businessName: r.business_name, businessSlug: r.business_slug }));
}

export async function getPublicBusiness(slug: string) {
  const found = await query<BusinessRow>(`SELECT ${COLUMNS} FROM businesses b JOIN users u ON u.id = b.owner_id WHERE b.slug = $1 AND ${PUBLIC_SQL}`, [slug]);
  const row = found.rows[0];
  if (!row) return null;
  const hunts = await query<{ id: string; title: string; message: string | null }>(
    `SELECT h.id, h.title, s.message FROM hunt_sponsorships s JOIN hunts h ON h.id = s.hunt_id
      WHERE s.business_id = $1 AND s.status = 'approved' AND h.visibility = 'open' AND h.status = 'active' AND h.deleted_at IS NULL AND h.moderation_status = 'ok'
      ORDER BY h.created_at DESC LIMIT 10`,
    [row.id],
  );
  return { ...toSummary(row), phone: row.phone, website: row.website, openingHours: row.opening_hours, sponsoredHunts: hunts.rows };
}

/* ------------------------------------------------------------------ */
/* Sponsored hunts: requests (exported for the tests)                   */
/* ------------------------------------------------------------------ */

export async function requestSponsorship(userId: string, businessId: string, huntId: string, message: string | null): Promise<void> {
  const business = await query<{ id: string; listed: boolean }>(
    `SELECT b.id, (${PUBLIC_SQL}) AS listed FROM businesses b JOIN users u ON u.id = b.owner_id WHERE b.id = $1::uuid AND b.owner_id = $2::uuid`,
    [businessId, userId],
  );
  if (!business.rows[0]) throw new HttpError(404, "Listing not found.", "not_found");
  if (!business.rows[0].listed) throw new HttpError(400, "Your listing must be live (approved and inside its listing period) before it can sponsor a hunt.", "listing_not_live");

  const hunt = await query<{ id: string }>(
    `SELECT id FROM hunts WHERE id = $1::uuid AND owner_id = $2::uuid AND visibility = 'open' AND deleted_at IS NULL AND moderation_status = 'ok' AND status IN ('draft', 'active')`,
    [huntId, userId],
  );
  if (!hunt.rows[0]) throw new HttpError(400, "You can only sponsor an OPEN hunt that you created.", "hunt_not_eligible");

  const saved = await query(
    `INSERT INTO hunt_sponsorships (hunt_id, business_id, message) VALUES ($1::uuid, $2::uuid, $3)
     ON CONFLICT (hunt_id) DO UPDATE SET business_id = EXCLUDED.business_id, message = EXCLUDED.message, status = 'pending', reviewed_at = NULL
       WHERE hunt_sponsorships.business_id = EXCLUDED.business_id OR hunt_sponsorships.status <> 'approved'
     RETURNING hunt_id`,
    [huntId, businessId, message],
  );
  if (!saved.rowCount) throw new HttpError(409, "This hunt already has an approved sponsor.", "already_sponsored");
}

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const directoryQuery = z.object({
  category: z.enum(BUSINESS_CATEGORIES).optional(),
  q: z.string().trim().min(2).max(60).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  radiusKm: z.coerce
    .number()
    .refine((v) => [5, 10, 25, 50].includes(v), "radiusKm must be 5, 10, 25 or 50")
    .optional(),
  limit: z.coerce.number().int().min(1).max(30).default(12),
  offset: z.coerce.number().int().min(0).max(500).default(0),
});

const slugParams = z.object({ slug: z.string().regex(/^[a-z0-9-]{1,60}$/) });
const idParams = z.object({ id: z.string().uuid() });
const huntParams = z.object({ huntId: z.string().uuid() });

const businessBody = z
  .object({
    name: z.string().trim().min(2).max(80),
    category: z.enum(BUSINESS_CATEGORIES),
    description: z.string().max(1500).default(""),
    addressText: z.string().max(300).optional(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    phone: z.string().max(40).optional(),
    website: z.string().max(300).optional(),
    openingHours: z.string().max(500).optional(),
  })
  .strict();

const updateBody = businessBody
  .partial()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change.")
  .refine((value) => (value.lat === undefined) === (value.lng === undefined), "Send lat and lng together.");

const reportBody = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const sponsorBody = z.object({ huntId: z.string().uuid(), message: z.string().max(300).optional() }).strict();

/* ------------------------------------------------------------------ */
/* Public routes                                                        */
/* ------------------------------------------------------------------ */

businessRouter.get(
  "/",
  optionalAuth,
  validate(directoryQuery, "query"),
  asyncHandler(async (req, res) => {
    const qy = getQuery<z.infer<typeof directoryQuery>>(req);
    res.json(
      await listDirectory({
        ...(qy.category ? { category: qy.category } : {}),
        ...(qy.q ? { q: qy.q } : {}),
        ...(qy.lat !== undefined && qy.lng !== undefined ? { lat: qy.lat, lng: qy.lng, radiusKm: qy.radiusKm ?? 25 } : {}),
        limit: qy.limit,
        offset: qy.offset,
      }),
    );
  }),
);

businessRouter.get(
  "/sponsored-hunts",
  optionalAuth,
  asyncHandler(async (_req, res) => {
    res.json({ items: await listSponsoredHunts(20) });
  }),
);

businessRouter.get(
  "/by-slug/:slug",
  optionalAuth,
  validate(slugParams, "params"),
  asyncHandler(async (req, res) => {
    const { slug } = getParams<z.infer<typeof slugParams>>(req);
    const business = await getPublicBusiness(slug);
    if (!business) throw new HttpError(404, "Place not found.", "not_found");
    res.json({ business });
  }),
);

businessRouter.get(
  "/hunt/:huntId",
  optionalAuth,
  validate(huntParams, "params"),
  asyncHandler(async (req, res) => {
    const { huntId } = getParams<z.infer<typeof huntParams>>(req);
    const result = await query<{ message: string | null; business_name: string; business_slug: string }>(
      `SELECT s.message, b.name AS business_name, b.slug AS business_slug
         FROM hunt_sponsorships s JOIN businesses b ON b.id = s.business_id JOIN users u ON u.id = b.owner_id
        WHERE s.hunt_id = $1 AND s.status = 'approved' AND ${PUBLIC_SQL}`,
      [huntId],
    );
    const row = result.rows[0];
    res.json({ sponsor: row ? { businessName: row.business_name, businessSlug: row.business_slug, message: row.message } : null });
  }),
);

/* ------------------------------------------------------------------ */
/* The owner's routes                                                   */
/* ------------------------------------------------------------------ */

businessRouter.get(
  "/mine",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query<BusinessRow>(`SELECT ${COLUMNS} FROM businesses b WHERE b.owner_id = $1 ORDER BY b.created_at DESC`, [req.auth!.userId]);
    res.json({ items: result.rows.map(toMine) });
  }),
);

businessRouter.get(
  "/my-hunts",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query<{ id: string; title: string; status: string }>(
      `SELECT id, title, status FROM hunts WHERE owner_id = $1 AND visibility = 'open' AND deleted_at IS NULL AND moderation_status = 'ok' AND status IN ('draft', 'active') ORDER BY created_at DESC LIMIT 50`,
      [req.auth!.userId],
    );
    res.json({ items: result.rows });
  }),
);

businessRouter.post(
  "/",
  requireAuth,
  writeLimiter,
  validate(businessBody),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const body = getBody<z.infer<typeof businessBody>>(req);

    const verified = await query("SELECT 1 FROM users WHERE id = $1 AND email_verified_at IS NOT NULL AND status = 'active'", [me]);
    if (!verified.rowCount) throw new HttpError(400, "Please verify your email address first.", "email_not_verified");
    const owned = await query<{ n: number }>("SELECT count(*)::int AS n FROM businesses WHERE owner_id = $1", [me]);
    if ((owned.rows[0]?.n ?? 0) >= MAX_PER_MEMBER) throw new HttpError(400, `You can have up to ${MAX_PER_MEMBER} listings.`, "limit_reached");

    const name = cleanLine(body.name, 80);
    if (name.length < 2) throw new HttpError(400, "Please give the place a name.", "validation");
    const phone = body.phone?.trim() ? normalizePhone(body.phone) : null;
    if (body.phone?.trim() && !phone) throw new HttpError(400, "That phone number does not look right. Use a form like 0712 345 678.", "invalid_phone");
    const website = body.website?.trim() ? normalizeWebsite(body.website) : null;
    if (body.website?.trim() && !website) throw new HttpError(400, "That website address does not look right.", "invalid_website");

    for (let attempt = 0; attempt < 5; attempt++) {
      const slug = `${slugify(name)}-${randomBytes(3).toString("hex")}`;
      try {
        const inserted = await query<BusinessRow>(
          `INSERT INTO businesses (owner_id, slug, name, category, description, address_text, location, phone, website, opening_hours)
           VALUES ($1, $2, $3, $4, $5, $6, ST_SetSRID(ST_MakePoint($7::float8, $8::float8), 4326)::geography, $9, $10, $11)
           RETURNING id, slug, name, category, description, address_text, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
                     phone, website, opening_hours, status, review_note, listed_until, featured, created_at`,
          [me, slug, name, body.category, cleanText(body.description, 1000), body.addressText ? cleanLine(body.addressText, 200) : null, body.lng, body.lat, phone, website, body.openingHours ? cleanText(body.openingHours, 300) : null],
        );
        res.status(201).json({ business: toMine(inserted.rows[0]!), message: "Submitted. A moderator will review your listing." });
        return;
      } catch (err) {
        if (!(typeof err === "object" && err !== null && (err as { code?: string }).code === "23505")) throw err;
      }
    }
    throw new HttpError(500, "Could not create a web address for the listing. Please try again.", "internal");
  }),
);

businessRouter.get(
  "/sponsorships/mine-placeholder",
  requireAuth,
  asyncHandler(async (_req, res) => {
    res.json({ items: [] });
  }),
);

businessRouter.delete(
  "/sponsorships/:huntId",
  requireAuth,
  writeLimiter,
  validate(huntParams, "params"),
  asyncHandler(async (req, res) => {
    const { huntId } = getParams<z.infer<typeof huntParams>>(req);
    const removed = await query(
      "DELETE FROM hunt_sponsorships s USING businesses b WHERE s.hunt_id = $1::uuid AND b.id = s.business_id AND b.owner_id = $2",
      [huntId, req.auth!.userId],
    );
    if (!removed.rowCount) throw new HttpError(404, "Sponsor label not found.", "not_found");
    res.json({ removed: true });
  }),
);

businessRouter.patch(
  "/:id",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(updateBody),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const body = getBody<z.infer<typeof updateBody>>(req);

    const found = await query<BusinessRow>(`SELECT ${COLUMNS} FROM businesses b WHERE b.id = $1::uuid AND b.owner_id = $2`, [id, me]);
    const row = found.rows[0];
    if (!row) throw new HttpError(404, "Listing not found.", "not_found");
    if (row.status === "suspended") throw new HttpError(403, "This listing is suspended. Please contact the team.", "listing_suspended");

    const sets: string[] = [];
    const values: unknown[] = [];
    const changed: string[] = [];
    const set = (column: string, value: unknown, field: string): void => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
      changed.push(field);
    };

    if (body.name !== undefined) {
      const name = cleanLine(body.name, 80);
      if (name.length < 2) throw new HttpError(400, "Please give the place a name.", "validation");
      if (name !== row.name) set("name", name, "name");
    }
    if (body.category !== undefined && body.category !== row.category) set("category", body.category, "category");
    if (body.description !== undefined) {
      const description = cleanText(body.description, 1000);
      if (description !== row.description) set("description", description, "description");
    }
    if (body.addressText !== undefined) {
      const address = cleanLine(body.addressText, 200) || null;
      if (address !== row.address_text) set("address_text", address, "addressText");
    }
    if (body.openingHours !== undefined) {
      const hours = cleanText(body.openingHours, 300) || null;
      if (hours !== row.opening_hours) set("opening_hours", hours, "openingHours");
    }
    if (body.phone !== undefined) {
      const phone = body.phone.trim() ? normalizePhone(body.phone) : null;
      if (body.phone.trim() && !phone) throw new HttpError(400, "That phone number does not look right. Use a form like 0712 345 678.", "invalid_phone");
      if (phone !== row.phone) set("phone", phone, "phone");
    }
    if (body.website !== undefined) {
      const website = body.website.trim() ? normalizeWebsite(body.website) : null;
      if (body.website.trim() && !website) throw new HttpError(400, "That website address does not look right.", "invalid_website");
      if (website !== row.website) set("website", website, "website");
    }
    if (body.lat !== undefined && body.lng !== undefined && (Math.abs(body.lat - row.lat) > 1e-6 || Math.abs(body.lng - row.lng) > 1e-6)) {
      values.push(body.lng, body.lat);
      sets.push(`location = ST_SetSRID(ST_MakePoint($${values.length - 1}::float8, $${values.length}::float8), 4326)::geography`);
      changed.push("location");
    }

    let resubmitted = false;
    if (sets.length > 0 && ((row.status === "approved" && needsReReview(changed)) || row.status === "rejected")) {
      sets.push("status = 'pending'", "review_note = NULL");
      resubmitted = true;
    }
    if (sets.length > 0) {
      values.push(id);
      await query(`UPDATE businesses SET ${sets.join(", ")} WHERE id = $${values.length}::uuid`, values);
    }
    const fresh = await query<BusinessRow>(`SELECT ${COLUMNS} FROM businesses b WHERE b.id = $1::uuid`, [id]);
    res.json({
      business: toMine(fresh.rows[0]!),
      message: resubmitted ? "Saved. Because you changed important details, a moderator will review the listing again before it shows." : "Saved.",
    });
  }),
);

businessRouter.delete(
  "/:id",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const removed = await query("DELETE FROM businesses WHERE id = $1::uuid AND owner_id = $2", [id, req.auth!.userId]);
    if (!removed.rowCount) throw new HttpError(404, "Listing not found.", "not_found");
    res.json({ deleted: true });
  }),
);

businessRouter.post(
  "/:id/report",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(reportBody),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const { reason } = getBody<z.infer<typeof reportBody>>(req);
    const target = await query<{ owner_id: string }>(`SELECT b.owner_id FROM businesses b JOIN users u ON u.id = b.owner_id WHERE b.id = $1::uuid AND ${PUBLIC_SQL}`, [id]);
    if (!target.rows[0]) throw new HttpError(404, "Place not found.", "not_found");
    if (target.rows[0].owner_id === me) throw new HttpError(400, "You cannot report your own listing.", "bad_request");
    const already = await query("SELECT 1 FROM reports WHERE reporter_id = $1 AND target_type = 'business' AND target_id = $2::uuid AND status = 'open'", [me, id]);
    if (already.rowCount) throw new HttpError(409, "You have already reported this place. A moderator will look at it.", "already_reported");
    await query("INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES ($1, 'business', $2::uuid, $3)", [me, id, cleanText(reason, 1000)]);
    res.status(201).json({ reported: true });
  }),
);

businessRouter.post(
  "/:id/sponsor-hunt",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(sponsorBody),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const body = getBody<z.infer<typeof sponsorBody>>(req);
    await requestSponsorship(req.auth!.userId, id, body.huntId, body.message ? cleanLine(body.message, 200) || null : null);
    res.status(201).json({ requested: true, message: "Sent. A moderator will review the sponsor label." });
  }),
);

businessRouter.get(
  "/:id/sponsorships",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const result = await query<{ hunt_id: string; title: string; message: string | null; status: string }>(
      `SELECT s.hunt_id, h.title, s.message, s.status
         FROM hunt_sponsorships s JOIN hunts h ON h.id = s.hunt_id JOIN businesses b ON b.id = s.business_id
        WHERE s.business_id = $1::uuid AND b.owner_id = $2 AND h.deleted_at IS NULL ORDER BY s.created_at DESC LIMIT 50`,
      [id, req.auth!.userId],
    );
    res.json({ items: result.rows.map((r) => ({ huntId: r.hunt_id, title: r.title, message: r.message, status: r.status })) });
  }),
);

// File: server/src/modules/business/business.ts
// End of file