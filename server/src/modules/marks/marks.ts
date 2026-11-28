/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/marks/marks.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The heart of E Marks the Spot: everything about "marks" (a place a person has been). Mounted at /api/v1/marks.
 *
 * DETAILED EXPLANATION:
 *   CREATING AND EDITING
 *     POST /                    create a mark: title, description, exact location, category, transport mode, tags, visibility
 *                               (private by default or the user's own default), "hide exact location", visited date, optional
 *                               footstep trail. Limited to MAX_MARKS_PER_DAY per person (anti-spam).
 *     PATCH /:id                edit any field (owner only).      POST /bulk   delete / restore / change visibility of up to 100 marks.
 *     DELETE /:id               move to trash (soft delete).      POST /:id/restore   bring back within 30 days.
 *     DELETE /:id/permanent     erase forever, including photos in the cloud.
 *   READING
 *     GET /mine                 own marks, paged, filter by category / visibility / tag / text, or trash=true.
 *     GET /:id                  one mark (404 if the viewer may not see it - never 403).
 *     GET /by-user/:userId      a person's marks that the viewer may see (profile page).
 *     GET /nearby               marks within a radius of a point, closest first.      GET /map   marks inside a map rectangle (pins).
 *     GET /search               full-text search over title, description and place name, plus category/tag filters.
 *     GET /memories/today       "on this day" - the user's own marks from this date in earlier years.
 *     GET /stats/me             personal footprint: totals, by category, per month, top tags, distance walked, likes received.
 *     GET /meta                 allowed categories, transport modes and visibilities for the apps' pickers.
 *   FOOTSTEP TRAILS
 *     GET /:id/trail            the trail as GeoJSON (owner, or others only if the owner shared it and did not hide the location).
 *     PUT /:id/trail            replace the trail.   POST /:id/trail/points   append points while recording live.   DELETE /:id/trail
 *     Trails are simplified (Douglas-Peucker, 3 m) before saving to keep storage small and maps fast.
 *   SHARE LINKS
 *     POST /:id/shares          create a revocable, expiring link (works even for private marks, because the owner chose to share it).
 *     GET /:id/shares  list.    DELETE /:id/shares/:shareId  revoke.    GET /shared/:token  open a link (public, no sign-in needed).
 *   PRIVACY (enforced here and in lib/visibility.ts + lib/mark-view.ts)
 *     - Every read query uses canViewMarkSql(): private / friends / public, blocks, moderation and deleted state.
 *     - Marks with "hide exact location" never appear in other people's nearby/map results and are shown shifted by a fixed amount.
 *     - Photos are served by lib/mark-view.ts; their upload is handled by modules/media/media.ts.
 *
 * CONNECTS TO: lib/geo, lib/pagination, lib/visibility, lib/mark-view, modules/media (cloud deletion), security middleware.
 *
 * AI NOTE: Static routes (meta, mine, nearby, ...) MUST stay above the "/:id" routes or Express will treat "mine" as an id.
 *          Every owner action filters by owner_id inside the SQL. Never return a raw database row; use serializeMarks().
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { env } from "../../config/config";
import { query, withTransaction } from "../../db/database";
import {
  HttpError,
  asyncHandler,
  optionalAuth,
  recordAudit,
  requireAuth,
  validate,
  writeLimiter,
} from "../../middleware/security-middleware";
import { generateOpaqueToken, hashToken, sanitizeUserText } from "../../security/security-core";
import {
  bboxQuerySchema,
  coordinateSchema,
  haversineMeters,
  nearbyPointQuerySchema,
  simplifyTrail,
  toLineStringWkt,
  toPointWkt,
  trailDurationSeconds,
  trailLengthMeters,
  trailPointSchema,
  trailSchema,
  type TrailPoint,
} from "../../lib/geo";
import { applyCursor, buildPage, decodeCursor, pageQuerySchema } from "../../lib/pagination";
import { canViewMarkSql, locationSearchableSql } from "../../lib/visibility";
import {
  MARK_CATEGORIES,
  TRANSPORT_MODES,
  VISIBILITIES,
  markSelectSql,
  serializeMarks,
  type MarkRow,
} from "../../lib/mark-view";
import { destroyCloudinaryAssets } from "../media/media";

export const marksRouter = Router();

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const categoryEnum = z.enum(MARK_CATEGORIES);
const transportEnum = z.enum(TRANSPORT_MODES);
const visibilityEnum = z.enum(VISIBILITIES);

const isoDate = z
  .string()
  .datetime({ offset: true })
  .refine((s) => new Date(s).getTime() <= Date.now() + 10 * 60_000, "The visited date cannot be in the future.");

const tagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(30)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, "Tags may contain letters, numbers, - and _ only.");
const tagsSchema = z.array(tagSchema).max(10).transform((tags) => [...new Set(tags)]);

const idParams = z.object({ id: z.string().uuid() });
const shareParams = z.object({ id: z.string().uuid(), shareId: z.string().uuid() });
const userParams = z.object({ userId: z.string().uuid() });
const tokenParams = z.object({ token: z.string().min(20).max(100) });

const createMarkSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).optional(),
    location: coordinateSchema,
    placeName: z.string().trim().max(160).optional(),
    category: categoryEnum.default("general"),
    transportMode: transportEnum.optional(),
    visibility: visibilityEnum.optional(),
    hideExactLocation: z.boolean().default(false),
    shareTrail: z.boolean().default(false),
    visitedAt: isoDate.optional(),
    tags: tagsSchema.optional(),
    trail: z.object({ points: trailSchema }).strict().optional(),
  })
  .strict();

const updateMarkSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    location: coordinateSchema.optional(),
    placeName: z.string().trim().max(160).nullable().optional(),
    category: categoryEnum.optional(),
    transportMode: transportEnum.nullable().optional(),
    visibility: visibilityEnum.optional(),
    hideExactLocation: z.boolean().optional(),
    shareTrail: z.boolean().optional(),
    visitedAt: isoDate.optional(),
    tags: tagsSchema.optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, "Nothing to update.");

const mineQuerySchema = pageQuerySchema.extend({
  category: categoryEnum.optional(),
  visibility: visibilityEnum.optional(),
  tag: tagSchema.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  trash: z.enum(["true", "false"]).default("false"),
});

const searchQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(2).max(100),
  category: categoryEnum.optional(),
  tag: tagSchema.optional(),
});

const nearbyQuerySchema = nearbyPointQuerySchema.extend({ category: categoryEnum.optional() });

const bulkSchema = z
  .object({
    ids: z.array(z.string().uuid()).min(1).max(100),
    action: z.enum(["delete", "restore", "set_visibility"]),
    visibility: visibilityEnum.optional(),
  })
  .strict()
  .refine((b) => b.action !== "set_visibility" || b.visibility !== undefined, "visibility is required for set_visibility.");

const trailBodySchema = z.object({ points: trailSchema }).strict();
const trailAppendSchema = z.object({ points: z.array(trailPointSchema).min(1).max(500) }).strict();
const createShareSchema = z.object({ expiresInDays: z.number().int().min(1).max(365).default(30) }).strict();

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

async function fetchVisibleMark(id: string, viewerId: string | null): Promise<MarkRow | undefined> {
  const result = await query<MarkRow>(`${markSelectSql("$1")} WHERE m.id = $2 AND ${canViewMarkSql("$1")}`, [viewerId, id]);
  return result.rows[0];
}

async function sendMark(res: Response, id: string, viewerId: string | null, status = 200): Promise<void> {
  const row = await fetchVisibleMark(id, viewerId);
  if (!row) throw new HttpError(404, "Mark not found.", "not_found");
  const [mark] = await serializeMarks([row], viewerId);
  res.status(status).json({ mark });
}

async function assertOwnMark(id: string, userId: string): Promise<void> {
  const result = await query("SELECT 1 FROM marks WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL", [id, userId]);
  if (!result.rowCount) throw new HttpError(404, "Mark not found.", "not_found");
}

function prepareTrail(points: TrailPoint[]): { wkt: string; distanceM: number; durationS: number | null } | null {
  const simplified = simplifyTrail(points, 3);
  if (simplified.length < 2) return null;
  return {
    wkt: toLineStringWkt(simplified),
    distanceM: Math.round(trailLengthMeters(simplified)),
    durationS: trailDurationSeconds(points),
  };
}

async function sendPage(res: Response, rows: MarkRow[], limit: number, viewerId: string | null): Promise<void> {
  const page = buildPage(rows, limit);
  res.json({ items: await serializeMarks(page.items, viewerId), nextCursor: page.nextCursor });
}

/* ------------------------------------------------------------------ */
/* Static reads (must stay above /:id)                                  */
/* ------------------------------------------------------------------ */

marksRouter.get("/meta", (_req, res) => {
  res.json({
    categories: MARK_CATEGORIES,
    transportModes: TRANSPORT_MODES,
    visibilities: VISIBILITIES,
    limits: { title: 120, description: 2000, tags: 10, trailPointsPerRequest: 5000, marksPerDay: env.MAX_MARKS_PER_DAY, photosPerMark: env.MAX_PHOTOS_PER_MARK },
  });
});

marksRouter.get(
  "/mine",
  requireAuth,
  validate(mineQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const qy = getQuery<z.infer<typeof mineQuerySchema>>(req);
    const params: unknown[] = [userId];
    const where = ["m.owner_id = $1", qy.trash === "true" ? "m.deleted_at IS NOT NULL" : "m.deleted_at IS NULL"];

    if (qy.category) {
      params.push(qy.category);
      where.push(`m.category = $${params.length}`);
    }
    if (qy.visibility) {
      params.push(qy.visibility);
      where.push(`m.visibility = $${params.length}`);
    }
    if (qy.tag) {
      params.push(qy.tag);
      where.push(`m.tags @> ARRAY[$${params.length}]::text[]`);
    }
    if (qy.q) {
      params.push(qy.q);
      where.push(`m.search_vector @@ plainto_tsquery('simple', $${params.length})`);
    }
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params);
    params.push(qy.limit + 1);

    const result = await query<MarkRow>(
      `${markSelectSql("$1")} WHERE ${where.join(" AND ")} ${cursorSql} ORDER BY m.created_at DESC, m.id DESC LIMIT $${params.length}`,
      params,
    );
    await sendPage(res, result.rows, qy.limit, userId);
  }),
);

marksRouter.get(
  "/nearby",
  optionalAuth,
  validate(nearbyQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const qy = getQuery<z.infer<typeof nearbyQuerySchema>>(req);
    const point = "ST_SetSRID(ST_MakePoint($2::float8, $3::float8), 4326)::geography";
    const params: unknown[] = [viewerId, qy.lng, qy.lat, qy.radius];
    const where = [`ST_DWithin(m.location, ${point}, $4::float8)`, canViewMarkSql("$1"), locationSearchableSql("$1")];
    if (qy.category) {
      params.push(qy.category);
      where.push(`m.category = $${params.length}`);
    }
    params.push(qy.limit);

    const result = await query<MarkRow>(
      `${markSelectSql("$1")} WHERE ${where.join(" AND ")} ORDER BY ST_Distance(m.location, ${point}), m.id LIMIT $${params.length}`,
      params,
    );
    const marks = await serializeMarks(result.rows, viewerId);
    res.json({
      items: marks.map((mark) => ({
        ...mark,
        distanceM: Math.round(haversineMeters({ lat: qy.lat, lng: qy.lng }, mark.location)),
      })),
    });
  }),
);

marksRouter.get(
  "/map",
  optionalAuth,
  validate(bboxQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const b = getQuery<z.infer<typeof bboxQuerySchema>>(req);
    const result = await query(
      `SELECT m.id, ST_Y(m.location::geometry) AS lat, ST_X(m.location::geometry) AS lng, m.title, m.category, m.visibility,
              o.username AS owner_username,
              (SELECT mm.url FROM mark_media mm WHERE mm.mark_id = m.id ORDER BY mm.sort_order, mm.created_at LIMIT 1) AS thumb_url
         FROM marks m JOIN users o ON o.id = m.owner_id
        WHERE m.location && ST_MakeEnvelope($2::float8, $3::float8, $4::float8, $5::float8, 4326)::geography
          AND ${canViewMarkSql("$1")} AND ${locationSearchableSql("$1")}
        ORDER BY m.created_at DESC LIMIT $6`,
      [viewerId, b.minLng, b.minLat, b.maxLng, b.maxLat, b.limit],
    );
    res.json({
      items: result.rows.map((r) => ({
        id: r.id,
        lat: r.lat,
        lng: r.lng,
        title: r.title,
        category: r.category,
        visibility: r.visibility,
        ownerUsername: r.owner_username,
        thumbUrl: r.thumb_url,
      })),
    });
  }),
);

marksRouter.get(
  "/search",
  optionalAuth,
  validate(searchQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const qy = getQuery<z.infer<typeof searchQuerySchema>>(req);
    const params: unknown[] = [viewerId, qy.q];
    const where = [canViewMarkSql("$1"), `m.search_vector @@ plainto_tsquery('simple', $2)`];
    if (qy.category) {
      params.push(qy.category);
      where.push(`m.category = $${params.length}`);
    }
    if (qy.tag) {
      params.push(qy.tag);
      where.push(`m.tags @> ARRAY[$${params.length}]::text[]`);
    }
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params);
    params.push(qy.limit + 1);
    const result = await query<MarkRow>(
      `${markSelectSql("$1")} WHERE ${where.join(" AND ")} ${cursorSql} ORDER BY m.created_at DESC, m.id DESC LIMIT $${params.length}`,
      params,
    );
    await sendPage(res, result.rows, qy.limit, viewerId);
  }),
);

marksRouter.get(
  "/memories/today",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const result = await query<MarkRow>(
      `${markSelectSql("$1")}
        WHERE m.owner_id = $1 AND m.deleted_at IS NULL
          AND to_char(m.visited_at AT TIME ZONE 'UTC', 'MM-DD') = to_char(now() AT TIME ZONE 'UTC', 'MM-DD')
          AND m.visited_at < date_trunc('year', now())
        ORDER BY m.visited_at DESC LIMIT 50`,
      [userId],
    );
    const marks = await serializeMarks(result.rows, userId);
    const thisYear = new Date().getUTCFullYear();
    res.json({
      items: marks.map((mark) => ({ ...mark, yearsAgo: thisYear - new Date(mark.visitedAt).getUTCFullYear() })),
    });
  }),
);

marksRouter.get(
  "/stats/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const [totals, byCategory, monthly, topTags] = await Promise.all([
      query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE visibility = 'public')::int AS public_count,
                count(*) FILTER (WHERE visibility = 'friends')::int AS friends_count,
                count(*) FILTER (WHERE visibility = 'private')::int AS private_count,
                COALESCE(sum(trail_distance_m), 0)::float8 AS trail_distance_m,
                COALESCE(sum(like_count), 0)::int AS likes_received,
                COALESCE(sum(comment_count), 0)::int AS comments_received,
                min(visited_at) AS first_visit, max(visited_at) AS last_visit
           FROM marks WHERE owner_id = $1 AND deleted_at IS NULL`,
        [userId],
      ),
      query(`SELECT category, count(*)::int AS n FROM marks WHERE owner_id = $1 AND deleted_at IS NULL GROUP BY category ORDER BY n DESC`, [userId]),
      query(
        `SELECT to_char(date_trunc('month', visited_at), 'YYYY-MM') AS month, count(*)::int AS n
           FROM marks WHERE owner_id = $1 AND deleted_at IS NULL AND visited_at > now() - interval '12 months'
          GROUP BY 1 ORDER BY 1`,
        [userId],
      ),
      query(
        `SELECT tag, count(*)::int AS n FROM marks, unnest(tags) AS tag
          WHERE owner_id = $1 AND deleted_at IS NULL GROUP BY tag ORDER BY n DESC LIMIT 10`,
        [userId],
      ),
    ]);
    const t = totals.rows[0]!;
    res.json({
      totals: {
        marks: t.total,
        public: t.public_count,
        friends: t.friends_count,
        private: t.private_count,
        trailDistanceM: Math.round(t.trail_distance_m),
        likesReceived: t.likes_received,
        commentsReceived: t.comments_received,
        firstVisit: t.first_visit,
        lastVisit: t.last_visit,
      },
      byCategory: byCategory.rows,
      perMonth: monthly.rows,
      topTags: topTags.rows,
    });
  }),
);

marksRouter.get(
  "/by-user/:userId",
  optionalAuth,
  validate(userParams, "params"),
  validate(pageQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const { userId } = getParams<z.infer<typeof userParams>>(req);
    const qy = getQuery<z.infer<typeof pageQuerySchema>>(req);
    const params: unknown[] = [viewerId, userId];
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params);
    params.push(qy.limit + 1);
    const result = await query<MarkRow>(
      `${markSelectSql("$1")} WHERE m.owner_id = $2 AND ${canViewMarkSql("$1")} ${cursorSql}
        ORDER BY m.created_at DESC, m.id DESC LIMIT $${params.length}`,
      params,
    );
    await sendPage(res, result.rows, qy.limit, viewerId);
  }),
);

/* ------------------------------------------------------------------ */
/* Share links: public open                                             */
/* ------------------------------------------------------------------ */

marksRouter.get(
  "/shared/:token",
  optionalAuth,
  validate(tokenParams, "params"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const { token } = getParams<z.infer<typeof tokenParams>>(req);

    const share = await query<{ mark_id: string }>(
      `UPDATE mark_shares SET view_count = view_count + 1
        WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() RETURNING mark_id`,
      [hashToken(token)],
    );
    const markId = share.rows[0]?.mark_id;
    if (!markId) throw new HttpError(404, "This link is invalid or has expired.", "not_found");

    // The owner chose to share this mark, so private marks are allowed here - but deleted/moderated ones are not.
    const result = await query<MarkRow>(
      `${markSelectSql("$1")} WHERE m.id = $2 AND m.deleted_at IS NULL AND m.moderation_status = 'ok' AND o.status = 'active'`,
      [viewerId, markId],
    );
    const row = result.rows[0];
    if (!row) throw new HttpError(404, "This link is invalid or has expired.", "not_found");
    const [mark] = await serializeMarks([row], viewerId);
    res.json({ mark, shared: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Create, bulk                                                         */
/* ------------------------------------------------------------------ */

marksRouter.post(
  "/",
  requireAuth,
  writeLimiter,
  validate(createMarkSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const b = req.body as z.infer<typeof createMarkSchema>;

    const today = await query<{ n: number }>(
      "SELECT count(*)::int AS n FROM marks WHERE owner_id = $1 AND created_at > now() - interval '24 hours'",
      [userId],
    );
    if ((today.rows[0]?.n ?? 0) >= env.MAX_MARKS_PER_DAY) {
      throw new HttpError(429, "You have reached the daily limit of marks. Please try again tomorrow.", "daily_limit");
    }

    let visibility: string | undefined = b.visibility;
    if (!visibility) {
      const u = await query<{ default_visibility: string }>("SELECT default_visibility FROM users WHERE id = $1", [userId]);
      visibility = u.rows[0]?.default_visibility ?? "private";
    }

    const title = sanitizeUserText(b.title, 120);
    if (!title) throw new HttpError(400, "A mark needs a title.", "validation_error");
    const trail = b.trail ? prepareTrail(b.trail.points) : null;

    const inserted = await query<{ id: string }>(
      `INSERT INTO marks (owner_id, title, description, location, accuracy_m, trail, place_name, category, transport_mode,
                          visibility, hide_exact_location, visited_at, tags, share_trail, trail_distance_m, trail_duration_s)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4::float8, $5::float8), 4326)::geography, $6, ST_GeogFromText($7::text),
               $8, $9, $10, $11, $12, COALESCE($13::timestamptz, now()), $14::text[], $15, $16, $17)
       RETURNING id`,
      [
        userId,
        title,
        b.description ? sanitizeUserText(b.description, 2000) : null,
        b.location.lng,
        b.location.lat,
        b.location.accuracy ?? null,
        trail?.wkt ?? null,
        b.placeName ? sanitizeUserText(b.placeName, 160) : null,
        b.category,
        b.transportMode ?? null,
        visibility,
        b.hideExactLocation,
        b.visitedAt ?? null,
        b.tags ?? [],
        b.shareTrail,
        trail?.distanceM ?? null,
        trail?.durationS ?? null,
      ],
    );
    await sendMark(res, inserted.rows[0]!.id, userId, 201);
  }),
);

marksRouter.post(
  "/bulk",
  requireAuth,
  writeLimiter,
  validate(bulkSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const b = req.body as z.infer<typeof bulkSchema>;
    let result;
    if (b.action === "delete") {
      result = await query(
        "UPDATE marks SET deleted_at = now() WHERE id = ANY($1::uuid[]) AND owner_id = $2 AND deleted_at IS NULL",
        [b.ids, userId],
      );
    } else if (b.action === "restore") {
      result = await query(
        "UPDATE marks SET deleted_at = NULL WHERE id = ANY($1::uuid[]) AND owner_id = $2 AND deleted_at > now() - interval '30 days'",
        [b.ids, userId],
      );
    } else {
      result = await query(
        "UPDATE marks SET visibility = $3 WHERE id = ANY($1::uuid[]) AND owner_id = $2 AND deleted_at IS NULL",
        [b.ids, userId, b.visibility],
      );
    }
    res.json({ updated: result.rowCount ?? 0 });
  }),
);

/* ------------------------------------------------------------------ */
/* One mark                                                             */
/* ------------------------------------------------------------------ */

marksRouter.get(
  "/:id",
  optionalAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    await sendMark(res, getParams<z.infer<typeof idParams>>(req).id, req.auth?.userId ?? null);
  }),
);

marksRouter.patch(
  "/:id",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(updateMarkSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof updateMarkSchema>;

    const params: unknown[] = [id, userId];
    const sets: string[] = [];
    const add = (column: string, value: unknown, cast = ""): void => {
      params.push(value);
      sets.push(`${column} = $${params.length}${cast}`);
    };

    if (b.title !== undefined) add("title", sanitizeUserText(b.title, 120));
    if (b.description !== undefined) add("description", b.description === null ? null : sanitizeUserText(b.description, 2000));
    if (b.placeName !== undefined) add("place_name", b.placeName === null ? null : sanitizeUserText(b.placeName, 160));
    if (b.category !== undefined) add("category", b.category);
    if (b.transportMode !== undefined) add("transport_mode", b.transportMode);
    if (b.visibility !== undefined) add("visibility", b.visibility);
    if (b.hideExactLocation !== undefined) add("hide_exact_location", b.hideExactLocation);
    if (b.shareTrail !== undefined) add("share_trail", b.shareTrail);
    if (b.visitedAt !== undefined) add("visited_at", b.visitedAt, "::timestamptz");
    if (b.tags !== undefined) add("tags", b.tags, "::text[]");
    if (b.location !== undefined) {
      params.push(b.location.lng, b.location.lat);
      sets.push(`location = ST_SetSRID(ST_MakePoint($${params.length - 1}::float8, $${params.length}::float8), 4326)::geography`);
      add("accuracy_m", b.location.accuracy ?? null);
    }

    const result = await query(
      `UPDATE marks SET ${sets.join(", ")} WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL`,
      params,
    );
    if (!result.rowCount) throw new HttpError(404, "Mark not found.", "not_found");
    await sendMark(res, id, userId);
  }),
);

marksRouter.delete(
  "/:id",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const result = await query("UPDATE marks SET deleted_at = now() WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL", [id, req.auth!.userId]);
    if (!result.rowCount) throw new HttpError(404, "Mark not found.", "not_found");
    res.status(204).end();
  }),
);

marksRouter.post(
  "/:id/restore",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const result = await query(
      "UPDATE marks SET deleted_at = NULL WHERE id = $1 AND owner_id = $2 AND deleted_at > now() - interval '30 days'",
      [id, userId],
    );
    if (!result.rowCount) throw new HttpError(404, "That mark is not in your trash, or it was deleted more than 30 days ago.", "not_found");
    await sendMark(res, id, userId);
  }),
);

marksRouter.delete(
  "/:id/permanent",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const media = await query<{ public_id: string }>(
      `SELECT mm.public_id FROM mark_media mm JOIN marks m ON m.id = mm.mark_id
        WHERE m.id = $1 AND m.owner_id = $2 AND mm.public_id IS NOT NULL`,
      [id, userId],
    );
    const deleted = await query("DELETE FROM marks WHERE id = $1 AND owner_id = $2", [id, userId]);
    if (!deleted.rowCount) throw new HttpError(404, "Mark not found.", "not_found");
    void destroyCloudinaryAssets(media.rows.map((r) => r.public_id));
    res.status(204).end();
  }),
);

/* ------------------------------------------------------------------ */
/* Footstep trails                                                      */
/* ------------------------------------------------------------------ */

marksRouter.get(
  "/:id/trail",
  optionalAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const result = await query<{
      owner_id: string;
      share_trail: boolean;
      hide_exact_location: boolean;
      geojson: unknown;
      trail_distance_m: number | null;
      trail_duration_s: number | null;
    }>(
      `SELECT m.owner_id, m.share_trail, m.hide_exact_location, ST_AsGeoJSON(m.trail::geometry, 6)::json AS geojson,
              m.trail_distance_m, m.trail_duration_s
         FROM marks m JOIN users o ON o.id = m.owner_id
        WHERE m.id = $2 AND m.trail IS NOT NULL AND ${canViewMarkSql("$1")}`,
      [viewerId, id],
    );
    const row = result.rows[0];
    const allowed = row && (row.owner_id === viewerId || (row.share_trail && !row.hide_exact_location));
    if (!row || !allowed) throw new HttpError(404, "No trail available for this mark.", "not_found");
    res.json({ trail: row.geojson, distanceM: row.trail_distance_m, durationS: row.trail_duration_s });
  }),
);

marksRouter.put(
  "/:id/trail",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(trailBodySchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof trailBodySchema>;
    const trail = prepareTrail(b.points);
    if (!trail) throw new HttpError(400, "The trail needs at least two different points.", "validation_error");

    const result = await query(
      `UPDATE marks SET trail = ST_GeogFromText($3::text), trail_distance_m = $4, trail_duration_s = $5
        WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL`,
      [id, userId, trail.wkt, trail.distanceM, trail.durationS],
    );
    if (!result.rowCount) throw new HttpError(404, "Mark not found.", "not_found");
    res.json({ distanceM: trail.distanceM, durationS: trail.durationS });
  }),
);

marksRouter.post(
  "/:id/trail/points",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(trailAppendSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof trailAppendSchema>;

    const distanceM = await withTransaction(async (client) => {
      const current = await client.query<{ has_trail: boolean; n: number }>(
        `SELECT (trail IS NOT NULL) AS has_trail, COALESCE(ST_NPoints(trail::geometry), 0) AS n
           FROM marks WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [id, userId],
      );
      const row = current.rows[0];
      if (!row) throw new HttpError(404, "Mark not found.", "not_found");
      if (!row.has_trail && b.points.length < 2) throw new HttpError(400, "Send at least 2 points to start a trail.", "validation_error");
      if (row.n + b.points.length > 20_000) throw new HttpError(400, "This trail is already very long. Start a new mark.", "trail_too_long");

      const wkt = b.points.length === 1 ? toPointWkt(b.points[0]!) : toLineStringWkt(b.points);
      const updated = await client.query<{ trail_distance_m: number }>(
        `UPDATE marks SET trail = nt.t, trail_distance_m = ST_Length(nt.t)
           FROM (SELECT (CASE WHEN m2.trail IS NULL THEN ST_GeomFromText($3, 4326)
                              ELSE ST_MakeLine(m2.trail::geometry, ST_GeomFromText($3, 4326)) END)::geography AS t
                   FROM marks m2 WHERE m2.id = $1) nt
          WHERE marks.id = $1 AND marks.owner_id = $2
          RETURNING marks.trail_distance_m`,
        [id, userId, wkt],
      );
      return Math.round(updated.rows[0]?.trail_distance_m ?? 0);
    });
    res.json({ distanceM });
  }),
);

marksRouter.delete(
  "/:id/trail",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const result = await query(
      "UPDATE marks SET trail = NULL, trail_distance_m = NULL, trail_duration_s = NULL, share_trail = FALSE WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL",
      [id, req.auth!.userId],
    );
    if (!result.rowCount) throw new HttpError(404, "Mark not found.", "not_found");
    res.status(204).end();
  }),
);

/* ------------------------------------------------------------------ */
/* Share links (owner)                                                  */
/* ------------------------------------------------------------------ */

marksRouter.post(
  "/:id/shares",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(createShareSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof createShareSchema>;
    await assertOwnMark(id, userId);

    const active = await query<{ n: number }>(
      "SELECT count(*)::int AS n FROM mark_shares WHERE mark_id = $1 AND revoked_at IS NULL AND expires_at > now()",
      [id],
    );
    if ((active.rows[0]?.n ?? 0) >= 10) throw new HttpError(400, "This mark already has 10 active share links. Revoke one first.", "too_many_shares");

    const token = generateOpaqueToken();
    const created = await query<{ id: string; expires_at: Date }>(
      `INSERT INTO mark_shares (mark_id, created_by, token_hash, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(days => $4::int)) RETURNING id, expires_at`,
      [id, userId, hashToken(token), b.expiresInDays],
    );
    await recordAudit(req, { action: "mark.share_created", targetType: "mark", targetId: id });
    res.status(201).json({
      id: created.rows[0]!.id,
      token,
      url: `${env.APP_BASE_URL}/s/${token}`,
      expiresAt: created.rows[0]!.expires_at,
    });
  }),
);

marksRouter.get(
  "/:id/shares",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    await assertOwnMark(id, req.auth!.userId);
    const result = await query(
      `SELECT id, expires_at, revoked_at, view_count, created_at FROM mark_shares WHERE mark_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [id],
    );
    res.json({
      items: result.rows.map((r) => ({
        id: r.id,
        expiresAt: r.expires_at,
        revokedAt: r.revoked_at,
        views: r.view_count,
        createdAt: r.created_at,
        active: r.revoked_at === null && new Date(r.expires_at) > new Date(),
      })),
    });
  }),
);

marksRouter.delete(
  "/:id/shares/:shareId",
  requireAuth,
  validate(shareParams, "params"),
  asyncHandler(async (req, res) => {
    const { id, shareId } = getParams<z.infer<typeof shareParams>>(req);
    const result = await query(
      `UPDATE mark_shares s SET revoked_at = now() FROM marks m
        WHERE s.id = $1 AND s.mark_id = $2 AND m.id = s.mark_id AND m.owner_id = $3 AND s.revoked_at IS NULL`,
      [shareId, id, req.auth!.userId],
    );
    if (!result.rowCount) throw new HttpError(404, "Share link not found.", "not_found");
    res.status(204).end();
  }),
);

// File: server/src/modules/marks/marks.ts
// End of file