/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/business/business-images.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Logos and photos for Places listings: the owner's upload tools, the public views, and the moderators' approval queue. Two routers: businessImagesRouter (mounted at /api/v1/business-images) and
 *   adminBusinessImagesRouter (mounted at /api/v1/admin/business-images, before /admin).
 *
 * DETAILED EXPLANATION:
 *   UPLOAD FLOW: the owner's browser asks POST /media/sign (purpose "hunt": the existing signed-upload flow), sends the picture straight to Cloudinary, then calls POST /business-images/mine/:businessId
 *   with the public id. The server checks that THIS member signed THAT file, that it was not used before, that the name starts with their own folder, that the listing is theirs and not suspended,
 *   then builds the delivery link itself (never trusting a client link) and saves the row as PENDING. A logo replaces the old logo; at most 4 photos.
 *   PUBLIC (no sign-in): GET /logos?ids=a,b,c (approved logos of PUBLIC listings, for the directory cards) and GET /by-slug/:slug (the approved logo and photos of one PUBLIC listing, else 404).
 *   OWNER: GET /mine/:businessId (all their pictures with status), POST /mine/:businessId, DELETE /mine/:businessId/:imageId.
 *   MODERATORS (content.moderate): GET /pending, POST /:imageId/review {decision: approve | reject, reason (required for reject)}, POST /business/:businessId/approve-all. Reject deletes the picture
 *   (and the cloud copy) and tells the owner why; every decision is audited (admin.business_image_reviewed).
 *   PRIVACY AND SAFETY: pending pictures are never public; a picture is public only while its listing is public (approved, inside its period, owner active); the delivery link strips camera metadata
 *   (Cloudinary f_auto,q_auto). The owner's identity is never in a public answer.
 *
 * CONNECTS TO: db tables business_media (migration 014), businesses, media_uploads; modules/media/media.ts (destroyCloudinaryAssets); lib/notify.ts.
 *
 * AI NOTE: Keep the "public" condition in every public query. Never accept a URL from the client. Business pictures use the upload purpose "hunt" on purpose (no change to the media module).
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { cloudinaryEnabled, env } from "../../config/config";
import { query, withTransaction } from "../../db/database";
import { notifyUser } from "../../lib/notify";
import { HttpError, asyncHandler, optionalAuth, recordAudit, requireAdmin, requireAuth, requirePermission, validate, writeLimiter } from "../../middleware/security-middleware";
import { destroyCloudinaryAssets } from "../media/media";

export const businessImagesRouter = Router();
export const adminBusinessImagesRouter = Router();

export type ImageKind = "logo" | "photo";
export const MAX_PHOTOS = 4;

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;
const getBody = <T>(req: Request): T => req.body as unknown as T;

/** A PUBLIC listing: approved, inside its listing period, owner active. `b` = businesses, `u` = owner. */
const PUBLIC_SQL = "b.status = 'approved' AND b.listed_until > now() AND u.status = 'active'";

export function imageUrl(publicId: string, kind: ImageKind): string {
  const transformation = kind === "logo" ? "f_auto,q_auto,w_400,h_400,c_fill" : "f_auto,q_auto,w_1600,c_limit";
  return `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/image/upload/${transformation}/${publicId}`;
}

export interface ImageInput {
  publicId: string;
  kind: ImageKind;
  width?: number;
  height?: number;
}

/* ------------------------------------------------------------------ */
/* Owner                                                                */
/* ------------------------------------------------------------------ */

export async function attachBusinessImage(userId: string, businessId: string, input: ImageInput): Promise<string> {
  if (!cloudinaryEnabled) throw new HttpError(503, "Photo uploads are not switched on yet.", "uploads_unavailable");
  const prefix = `${env.CLOUDINARY_FOLDER}/hunt/${userId}/`;
  if (!input.publicId.startsWith(prefix) || input.publicId.length > 200) throw new HttpError(400, "That upload does not belong to you.", "invalid_upload");

  const toDestroy: string[] = [];
  const id = await withTransaction(async (client) => {
    const business = await client.query<{ status: string }>("SELECT status FROM businesses WHERE id = $1::uuid AND owner_id = $2::uuid FOR UPDATE", [businessId, userId]);
    if (!business.rows[0]) throw new HttpError(404, "Listing not found.", "not_found");
    if (business.rows[0].status === "suspended") throw new HttpError(403, "This listing is suspended.", "listing_suspended");

    const upload = await client.query("SELECT 1 FROM media_uploads WHERE public_id = $1 AND owner_id = $2::uuid AND purpose = 'hunt' AND attached = FALSE FOR UPDATE", [input.publicId, userId]);
    if (!upload.rowCount) throw new HttpError(400, "That upload was not found or was already used.", "invalid_upload");

    if (input.kind === "logo") {
      const old = await client.query<{ public_id: string }>("DELETE FROM business_media WHERE business_id = $1::uuid AND kind = 'logo' RETURNING public_id", [businessId]);
      toDestroy.push(...old.rows.map((r) => r.public_id));
    } else {
      const count = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM business_media WHERE business_id = $1::uuid AND kind = 'photo'", [businessId]);
      if ((count.rows[0]?.n ?? 0) >= MAX_PHOTOS) throw new HttpError(400, `A listing can have up to ${MAX_PHOTOS} photos. Remove one first.`, "limit_reached");
    }

    const inserted = await client.query<{ id: string }>(
      "INSERT INTO business_media (business_id, public_id, url, kind, width, height) VALUES ($1::uuid, $2, $3, $4, $5, $6) RETURNING id",
      [businessId, input.publicId, imageUrl(input.publicId, input.kind), input.kind, input.width ?? null, input.height ?? null],
    );
    await client.query("UPDATE media_uploads SET attached = TRUE WHERE public_id = $1", [input.publicId]);
    return inserted.rows[0]!.id;
  });
  if (toDestroy.length > 0) void destroyCloudinaryAssets(toDestroy);
  return id;
}

export async function removeBusinessImage(userId: string, businessId: string, imageId: string): Promise<boolean> {
  const removed = await query<{ public_id: string }>(
    "DELETE FROM business_media m USING businesses b WHERE m.id = $1::uuid AND m.business_id = $2::uuid AND b.id = m.business_id AND b.owner_id = $3::uuid RETURNING m.public_id",
    [imageId, businessId, userId],
  );
  if (removed.rows.length === 0) return false;
  void destroyCloudinaryAssets(removed.rows.map((r) => r.public_id));
  return true;
}

export async function ownerImages(userId: string, businessId: string) {
  const result = await query<{ id: string; url: string; kind: ImageKind; status: string }>(
    `SELECT m.id, m.url, m.kind, m.status FROM business_media m JOIN businesses b ON b.id = m.business_id
      WHERE m.business_id = $1::uuid AND b.owner_id = $2::uuid ORDER BY m.kind DESC, m.created_at`,
    [businessId, userId],
  );
  return result.rows;
}

/* ------------------------------------------------------------------ */
/* Public                                                               */
/* ------------------------------------------------------------------ */

export async function listLogos(ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const result = await query<{ business_id: string; url: string }>(
    `SELECT m.business_id, m.url FROM business_media m JOIN businesses b ON b.id = m.business_id JOIN users u ON u.id = b.owner_id
      WHERE m.business_id = ANY($1::uuid[]) AND m.kind = 'logo' AND m.status = 'approved' AND ${PUBLIC_SQL}`,
    [ids],
  );
  return Object.fromEntries(result.rows.map((r) => [r.business_id, r.url]));
}

export async function publicImages(slug: string): Promise<{ logo: string | null; photos: Array<{ id: string; url: string }> } | null> {
  const business = await query<{ id: string }>(`SELECT b.id FROM businesses b JOIN users u ON u.id = b.owner_id WHERE b.slug = $1 AND ${PUBLIC_SQL}`, [slug]);
  const row = business.rows[0];
  if (!row) return null;
  const images = await query<{ id: string; url: string; kind: ImageKind }>("SELECT id, url, kind FROM business_media WHERE business_id = $1 AND status = 'approved' ORDER BY created_at", [row.id]);
  return { logo: images.rows.find((i) => i.kind === "logo")?.url ?? null, photos: images.rows.filter((i) => i.kind === "photo").map((i) => ({ id: i.id, url: i.url })) };
}

/* ------------------------------------------------------------------ */
/* Moderators                                                           */
/* ------------------------------------------------------------------ */

export async function pendingImages() {
  const result = await query<{ id: string; url: string; kind: ImageKind; business_id: string; business_name: string; owner_username: string; created_at: Date }>(
    `SELECT m.id, m.url, m.kind, m.business_id, b.name AS business_name, u.username::text AS owner_username, m.created_at
       FROM business_media m JOIN businesses b ON b.id = m.business_id JOIN users u ON u.id = b.owner_id
      WHERE m.status = 'pending' ORDER BY m.created_at LIMIT 100`,
  );
  return result.rows.map((r) => ({ id: r.id, url: r.url, kind: r.kind, businessId: r.business_id, businessName: r.business_name, ownerUsername: r.owner_username, createdAt: new Date(r.created_at).toISOString() }));
}

export async function reviewBusinessImage(imageId: string, decision: "approve" | "reject", reason?: string): Promise<boolean> {
  if (decision === "approve") {
    const done = await query("UPDATE business_media SET status = 'approved' WHERE id = $1::uuid AND status = 'pending'", [imageId]);
    return (done.rowCount ?? 0) > 0;
  }
  const removed = await query<{ public_id: string; business_id: string }>("DELETE FROM business_media WHERE id = $1::uuid AND status = 'pending' RETURNING public_id, business_id", [imageId]);
  const row = removed.rows[0];
  if (!row) return false;
  void destroyCloudinaryAssets([row.public_id]);
  const owner = await query<{ owner_id: string; name: string }>("SELECT owner_id, name FROM businesses WHERE id = $1", [row.business_id]);
  if (owner.rows[0]) {
    await notifyUser(owner.rows[0].owner_id, {
      type: "moderation.business",
      title: "A picture was not approved",
      body: `A picture for "${owner.rows[0].name}" was not approved${reason ? `: ${reason}` : "."} You can upload another one.`,
      data: {},
      push: false,
    });
  }
  return true;
}

export async function approveAllForBusiness(businessId: string): Promise<number> {
  const done = await query("UPDATE business_media SET status = 'approved' WHERE business_id = $1::uuid AND status = 'pending'", [businessId]);
  return done.rowCount ?? 0;
}

/* ------------------------------------------------------------------ */
/* Routes                                                               */
/* ------------------------------------------------------------------ */

const idsQuery = z.object({ ids: z.string().max(1200) });
const slugParams = z.object({ slug: z.string().regex(/^[a-z0-9-]{1,60}$/) });
const businessParams = z.object({ businessId: z.string().uuid() });
const imageParams = z.object({ businessId: z.string().uuid(), imageId: z.string().uuid() });
const attachBody = z.object({ publicId: z.string().min(10).max(200), kind: z.enum(["logo", "photo"]), width: z.number().int().positive().max(20000).optional(), height: z.number().int().positive().max(20000).optional() }).strict();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

businessImagesRouter.get(
  "/logos",
  optionalAuth,
  validate(idsQuery, "query"),
  asyncHandler(async (req, res) => {
    const ids = getQuery<z.infer<typeof idsQuery>>(req).ids.split(",").map((s) => s.trim()).filter((s) => UUID_RE.test(s)).slice(0, 30);
    res.json({ logos: await listLogos(ids) });
  }),
);

businessImagesRouter.get(
  "/by-slug/:slug",
  optionalAuth,
  validate(slugParams, "params"),
  asyncHandler(async (req, res) => {
    const result = await publicImages(getParams<z.infer<typeof slugParams>>(req).slug);
    if (!result) throw new HttpError(404, "Place not found.", "not_found");
    res.json(result);
  }),
);

businessImagesRouter.get(
  "/mine/:businessId",
  requireAuth,
  validate(businessParams, "params"),
  asyncHandler(async (req, res) => {
    res.json({ items: await ownerImages(req.auth!.userId, getParams<z.infer<typeof businessParams>>(req).businessId) });
  }),
);

businessImagesRouter.post(
  "/mine/:businessId",
  requireAuth,
  writeLimiter,
  validate(businessParams, "params"),
  validate(attachBody),
  asyncHandler(async (req, res) => {
    const { businessId } = getParams<z.infer<typeof businessParams>>(req);
    const body = getBody<z.infer<typeof attachBody>>(req);
    const id = await attachBusinessImage(req.auth!.userId, businessId, { publicId: body.publicId, kind: body.kind, ...(body.width ? { width: body.width } : {}), ...(body.height ? { height: body.height } : {}) });
    res.status(201).json({ id, status: "pending", message: "Uploaded. A moderator will check the picture before it shows." });
  }),
);

businessImagesRouter.delete(
  "/mine/:businessId/:imageId",
  requireAuth,
  writeLimiter,
  validate(imageParams, "params"),
  asyncHandler(async (req, res) => {
    const { businessId, imageId } = getParams<z.infer<typeof imageParams>>(req);
    if (!(await removeBusinessImage(req.auth!.userId, businessId, imageId))) throw new HttpError(404, "Picture not found.", "not_found");
    res.json({ removed: true });
  }),
);

/* ---------------- moderators ---------------- */

adminBusinessImagesRouter.use(requireAuth, requireAdmin, requirePermission("content.moderate"));

const reviewParams = z.object({ imageId: z.string().uuid() });
const reviewBody = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approve") }).strict(),
  z.object({ decision: z.literal("reject"), reason: z.string().trim().min(3).max(200) }).strict(),
]);

adminBusinessImagesRouter.get(
  "/pending",
  asyncHandler(async (_req, res) => {
    res.json({ items: await pendingImages() });
  }),
);

adminBusinessImagesRouter.post(
  "/:imageId/review",
  writeLimiter,
  validate(reviewParams, "params"),
  validate(reviewBody),
  asyncHandler(async (req, res) => {
    const { imageId } = getParams<z.infer<typeof reviewParams>>(req);
    const body = getBody<z.infer<typeof reviewBody>>(req);
    const done = await reviewBusinessImage(imageId, body.decision, body.decision === "reject" ? body.reason : undefined);
    if (!done) throw new HttpError(404, "No waiting picture found.", "not_found");
    await recordAudit(req, { action: "admin.business_image_reviewed", targetType: "business_media", targetId: imageId, metadata: { decision: body.decision } });
    res.json({ status: body.decision === "approve" ? "approved" : "rejected" });
  }),
);

adminBusinessImagesRouter.post(
  "/business/:businessId/approve-all",
  writeLimiter,
  validate(businessParams, "params"),
  asyncHandler(async (req, res) => {
    const { businessId } = getParams<z.infer<typeof businessParams>>(req);
    const approved = await approveAllForBusiness(businessId);
    await recordAudit(req, { action: "admin.business_image_reviewed", targetType: "business", targetId: businessId, metadata: { decision: "approve_all", count: approved } });
    res.json({ approved });
  }),
);

// File: server/src/modules/business/business-images.ts
// End of file