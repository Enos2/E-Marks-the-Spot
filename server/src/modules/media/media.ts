/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/media/media.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Photos for E Marks the Spot. Photos are uploaded directly from the phone or website to Cloudinary (a free-tier-friendly
 *   image host); this server only authorises the upload and records the result. Mounted at /api/v1/media.
 *
 * DETAILED EXPLANATION:
 *   WHY DIRECT UPLOAD: photos are big. Sending them through our server would be slow and expensive. Instead:
 *     1. POST /sign        the app asks for permission to upload. The server creates a random, user-specific file name
 *                          (public_id) and a SIGNATURE using the Cloudinary API secret (which never leaves the server), and
 *                          remembers the file name in media_uploads. Limited to MAX_UPLOAD_SIGNS_PER_DAY per person.
 *     2. The app sends the photo straight to Cloudinary with the returned fields. Only the allowed formats are accepted.
 *     3. POST /attach      the app tells us the upload finished. The server checks that THIS user signed THAT file name and
 *                          that it was not used before, that the mark belongs to them and has room (MAX_PHOTOS_PER_MARK), then
 *                          saves the photo link. Nobody can attach someone else's upload or invent an arbitrary link.
 *   OTHER ENDPOINTS
 *     POST /avatar         use an uploaded photo (purpose "avatar") as the profile picture.
 *     PATCH /:mediaId      change caption or order.     POST /reorder   set the order of all photos of a mark.
 *     DELETE /:mediaId     remove a photo (also deleted from Cloudinary, best effort).     GET /status   is uploading available?
 *   DELIVERY URL: saved links point at Cloudinary with "f_auto,q_auto,w_1600,c_limit": the image is converted to an efficient format,
 *   limited to 1600 px wide, and Cloudinary's delivery strips camera metadata such as GPS EXIF from the delivered copy. For small
 *   thumbnails clients can replace "w_1600" with "w_400" in the link.
 *   LIMITATION: the ORIGINAL upload stays on Cloudinary under its random, unguessable name. Do not publish raw public_ids.
 *   Until the three CLOUDINARY_* values are set in .env, uploads answer "not configured" and everything else keeps working.
 *
 * EXPORTS: mediaRouter, destroyCloudinaryAssets(publicIds) - reused by marks, users and admin modules for cleanup.
 *
 * AI NOTE: Never send CLOUDINARY_API_SECRET to a client. Never trust a client-supplied URL; only build URLs from our own cloud name.
 */
import crypto from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { cloudinaryEnabled, env, logger } from "../../config/config";
import { query, withTransaction } from "../../db/database";
import { HttpError, asyncHandler, requireAuth, validate, writeLimiter } from "../../middleware/security-middleware";
import { sanitizeUserText } from "../../security/security-core";

export const mediaRouter = Router();

const getParams = <T>(req: Request): T => req.params as unknown as T;

const ALLOWED_FORMATS = "jpg,jpeg,png,webp,heic,heif";
const MAX_BYTES = 15_000_000;

/* ------------------------------------------------------------------ */
/* Cloudinary helpers                                                   */
/* ------------------------------------------------------------------ */

function assertConfigured(): void {
  if (!cloudinaryEnabled) throw new HttpError(503, "Photo uploads are not configured on this server yet.", "media_unavailable");
}

/** Cloudinary signature: SHA-1 of "key=value&key=value" (keys sorted) followed directly by the API secret. */
function signParams(params: Record<string, string | number>): string {
  const toSign = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return crypto.createHash("sha1").update(toSign + env.CLOUDINARY_API_SECRET).digest("hex");
}

function deliveryUrl(publicId: string): string {
  return `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/image/upload/f_auto,q_auto,w_1600,c_limit/${publicId}`;
}

/** Deletes files from Cloudinary. Best effort: failures are logged and never thrown. */
export async function destroyCloudinaryAssets(publicIds: string[]): Promise<void> {
  if (!cloudinaryEnabled || publicIds.length === 0) return;
  await Promise.allSettled(
    publicIds.map(async (publicId) => {
      const timestamp = Math.floor(Date.now() / 1000);
      const body = new URLSearchParams({
        public_id: publicId,
        timestamp: String(timestamp),
        api_key: env.CLOUDINARY_API_KEY!,
        signature: signParams({ public_id: publicId, timestamp }),
      });
      const response = await fetch(`https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/destroy`, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) logger.warn({ status: response.status }, "Cloudinary destroy failed");
    }),
  );
}

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const publicIdSchema = z.string().regex(/^[A-Za-z0-9/_-]{10,250}$/, "Invalid file name.");
const mediaParams = z.object({ mediaId: z.string().uuid() });

const signSchema = z.object({ purpose: z.enum(["mark", "avatar", "hunt", "checkpoint"]).default("mark") }).strict();

const attachSchema = z
  .object({
    markId: z.string().uuid(),
    publicId: publicIdSchema,
    width: z.number().int().min(1).max(20_000).optional(),
    height: z.number().int().min(1).max(20_000).optional(),
    bytes: z.number().int().min(1).max(MAX_BYTES).optional(),
    caption: z.string().trim().max(300).optional(),
  })
  .strict();

const avatarSchema = z.object({ publicId: publicIdSchema }).strict();
const updateMediaSchema = z
  .object({ caption: z.string().trim().max(300).nullable().optional(), sortOrder: z.number().int().min(0).max(100).optional() })
  .strict()
  .refine((b) => Object.keys(b).length > 0, "Nothing to update.");
const reorderSchema = z
  .object({ markId: z.string().uuid(), mediaIds: z.array(z.string().uuid()).min(1).max(30) })
  .strict();

/* ------------------------------------------------------------------ */
/* Routes                                                               */
/* ------------------------------------------------------------------ */

mediaRouter.get("/status", (_req, res) => {
  res.json({ enabled: cloudinaryEnabled, maxPhotosPerMark: env.MAX_PHOTOS_PER_MARK, maxBytes: MAX_BYTES, allowedFormats: ALLOWED_FORMATS.split(",") });
});

mediaRouter.post(
  "/sign",
  requireAuth,
  writeLimiter,
  validate(signSchema),
  asyncHandler(async (req, res) => {
    assertConfigured();
    const userId = req.auth!.userId;
    const { purpose } = req.body as z.infer<typeof signSchema>;

    const recent = await query<{ n: number }>(
      "SELECT count(*)::int AS n FROM media_uploads WHERE owner_id = $1 AND created_at > now() - interval '24 hours'",
      [userId],
    );
    if ((recent.rows[0]?.n ?? 0) >= env.MAX_UPLOAD_SIGNS_PER_DAY) {
      throw new HttpError(429, "You have reached the daily photo upload limit. Please try again tomorrow.", "daily_limit");
    }

    const publicId = `${env.CLOUDINARY_FOLDER}/${purpose}/${userId}/${crypto.randomUUID()}`;
    const timestamp = Math.floor(Date.now() / 1000);
    const signed = { allowed_formats: ALLOWED_FORMATS, public_id: publicId, timestamp };

    await query("INSERT INTO media_uploads (public_id, owner_id, purpose) VALUES ($1, $2, $3)", [publicId, userId, purpose]);
    res.json({
      uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`,
      publicId,
      fields: { ...signed, api_key: env.CLOUDINARY_API_KEY, signature: signParams(signed) },
      expiresInSeconds: 3600,
    });
  }),
);

mediaRouter.post(
  "/attach",
  requireAuth,
  writeLimiter,
  validate(attachSchema),
  asyncHandler(async (req, res) => {
    assertConfigured();
    const userId = req.auth!.userId;
    const b = req.body as z.infer<typeof attachSchema>;

    const item = await withTransaction(async (client) => {
      const upload = await client.query(
        "SELECT 1 FROM media_uploads WHERE public_id = $1 AND owner_id = $2 AND purpose = 'mark' AND attached = FALSE FOR UPDATE",
        [b.publicId, userId],
      );
      if (!upload.rowCount) throw new HttpError(400, "That upload was not found or was already used.", "invalid_upload");

      const mark = await client.query<{ n: number }>(
        `SELECT (SELECT count(*)::int FROM mark_media WHERE mark_id = m.id) AS n
           FROM marks m WHERE m.id = $1 AND m.owner_id = $2 AND m.deleted_at IS NULL FOR UPDATE`,
        [b.markId, userId],
      );
      const count = mark.rows[0]?.n;
      if (count === undefined) throw new HttpError(404, "Mark not found.", "not_found");
      if (count >= env.MAX_PHOTOS_PER_MARK) {
        throw new HttpError(400, `A mark can have at most ${env.MAX_PHOTOS_PER_MARK} photos.`, "too_many_photos");
      }

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO mark_media (mark_id, owner_id, url, kind, width, height, bytes, public_id, caption, sort_order)
         VALUES ($1, $2, $3, 'photo', $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          b.markId,
          userId,
          deliveryUrl(b.publicId),
          b.width ?? null,
          b.height ?? null,
          b.bytes ?? null,
          b.publicId,
          b.caption ? sanitizeUserText(b.caption, 300) : null,
          count,
        ],
      );
      await client.query("UPDATE media_uploads SET attached = TRUE WHERE public_id = $1", [b.publicId]);
      return { id: inserted.rows[0]!.id, url: deliveryUrl(b.publicId), caption: b.caption ?? null, sortOrder: count };
    });
    res.status(201).json({ media: item });
  }),
);

mediaRouter.post(
  "/avatar",
  requireAuth,
  writeLimiter,
  validate(avatarSchema),
  asyncHandler(async (req, res) => {
    assertConfigured();
    const userId = req.auth!.userId;
    const { publicId } = req.body as z.infer<typeof avatarSchema>;

    const url = await withTransaction(async (client) => {
      const upload = await client.query(
        "SELECT 1 FROM media_uploads WHERE public_id = $1 AND owner_id = $2 AND purpose = 'avatar' AND attached = FALSE FOR UPDATE",
        [publicId, userId],
      );
      if (!upload.rowCount) throw new HttpError(400, "That upload was not found or was already used.", "invalid_upload");
      const link = `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/image/upload/f_auto,q_auto,w_400,h_400,c_fill,g_face/${publicId}`;
      await client.query("UPDATE users SET avatar_url = $2 WHERE id = $1", [userId, link]);
      await client.query("UPDATE media_uploads SET attached = TRUE WHERE public_id = $1", [publicId]);
      return link;
    });
    res.json({ avatarUrl: url });
  }),
);

mediaRouter.patch(
  "/:mediaId",
  requireAuth,
  validate(mediaParams, "params"),
  validate(updateMediaSchema),
  asyncHandler(async (req, res) => {
    const { mediaId } = getParams<z.infer<typeof mediaParams>>(req);
    const b = req.body as z.infer<typeof updateMediaSchema>;
    const params: unknown[] = [mediaId, req.auth!.userId];
    const sets: string[] = [];
    if (b.caption !== undefined) {
      params.push(b.caption === null ? null : sanitizeUserText(b.caption, 300));
      sets.push(`caption = $${params.length}`);
    }
    if (b.sortOrder !== undefined) {
      params.push(b.sortOrder);
      sets.push(`sort_order = $${params.length}`);
    }
    const result = await query(`UPDATE mark_media SET ${sets.join(", ")} WHERE id = $1 AND owner_id = $2`, params);
    if (!result.rowCount) throw new HttpError(404, "Photo not found.", "not_found");
    res.json({ ok: true });
  }),
);

mediaRouter.post(
  "/reorder",
  requireAuth,
  validate(reorderSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const b = req.body as z.infer<typeof reorderSchema>;
    await withTransaction(async (client) => {
      for (let index = 0; index < b.mediaIds.length; index++) {
        await client.query("UPDATE mark_media SET sort_order = $4 WHERE id = $1 AND mark_id = $2 AND owner_id = $3", [
          b.mediaIds[index],
          b.markId,
          userId,
          index,
        ]);
      }
    });
    res.json({ ok: true });
  }),
);

mediaRouter.delete(
  "/:mediaId",
  requireAuth,
  validate(mediaParams, "params"),
  asyncHandler(async (req, res) => {
    const { mediaId } = getParams<z.infer<typeof mediaParams>>(req);
    const result = await query<{ public_id: string | null }>(
      "DELETE FROM mark_media WHERE id = $1 AND owner_id = $2 RETURNING public_id",
      [mediaId, req.auth!.userId],
    );
    const row = result.rows[0];
    if (!row) throw new HttpError(404, "Photo not found.", "not_found");
    if (row.public_id) void destroyCloudinaryAssets([row.public_id]);
    res.status(204).end();
  }),
);

// File: server/src/modules/media/media.ts
// End of file