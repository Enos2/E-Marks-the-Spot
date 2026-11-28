/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/recommendations/recommendations.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   "Smart" suggestions: what to explore next. A ranked "For you" feed of marks, trending marks, popular places near you, people worth
 *   following, recommended treasure hunts, similar marks, and one combined call for the app's home screen. Mounted at /api/v1/recommendations.
 *
 * DETAILED EXPLANATION:
 *   THE "FOR YOU" SCORE (computed in the database, only over PUBLIC marks the person may see, from the last 180 days, not their own, not already liked):
 *     35%  popularity      likes x2 + comments x3 + reshares x4, on a log scale so one viral post does not drown everything
 *     25%  taste           how much of the person's own marks and likes are in the same category as this mark
 *     20%  closeness       only if the app sends the person's current lat/lng; fades with distance (10 km scale)
 *     10%  social          the mark's owner is followed by someone the person follows
 *     10%  freshness       fades over about 30 days
 *   New people with no history simply get popularity and freshness (the "cold start").
 *   PRIVACY RULES: marks with "hide exact location" get ZERO closeness points, so ranking can never be used to discover where they are.
 *   "Popular places" groups public marks by place name and only shows a place when AT LEAST 2 DIFFERENT PEOPLE marked it (so a single person's
 *   spot is never exposed), and never includes hidden-location marks. Blocks are respected everywhere. Every mark returned goes through
 *   lib/mark-view.ts, so the same privacy shaping as the rest of the app applies.
 *   ENDPOINTS
 *     GET /home?lat&lng          forYou(10) + trending(6) + people(6) + hunts(5) in ONE request (fast home screen)
 *     GET /for-you?lat&lng&limit&offset     GET /trending     GET /places?lat&lng&radius&category     GET /people     GET /hunts?lat&lng
 *     GET /similar/:markId       marks similar to one the person is looking at (same category / shared tags)
 *     GET /categories            what is popular right now, per category (for the Explore chips)
 *   FUTURE: replace the formula with a learned model once there is enough data; keep the same endpoints.
 *
 * CONNECTS TO: lib/visibility (canViewMarkSql), lib/mark-view (serializeMarks), modules/hunts (hunt tables).
 *
 * AI NOTE: Keep every query going through canViewMarkSql and the blocks check. Do not add a closeness boost for hidden-location marks.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import { asyncHandler, requireAuth, validate } from "../../middleware/security-middleware";
import { roundCoord } from "../../lib/geo";
import { assertCanViewMark, canViewMarkSql, locationSearchableSql } from "../../lib/visibility";
import { MARK_CATEGORIES, markSelectSql, serializeMarks, type MarkRow, type PublicMark } from "../../lib/mark-view";

export const recommendationsRouter = Router();

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;

const latQ = z.coerce.number().min(-90).max(90);
const lngQ = z.coerce.number().min(-180).max(180);
const bothOrNone = (q: { lat?: number | undefined; lng?: number | undefined }): boolean => (q.lat === undefined) === (q.lng === undefined);

const forYouQuerySchema = z
  .object({
    lat: latQ.optional(),
    lng: lngQ.optional(),
    limit: z.coerce.number().int().min(1).max(30).default(15),
    offset: z.coerce.number().int().min(0).max(200).default(0),
  })
  .refine(bothOrNone, "Send both lat and lng.");

const pointQuerySchema = z.object({ lat: latQ.optional(), lng: lngQ.optional() }).refine(bothOrNone, "Send both lat and lng.");

const limitQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(30).default(10) });

const placesQuerySchema = z.object({
  lat: latQ,
  lng: lngQ,
  radius: z.coerce.number().min(500).max(100_000).default(20_000),
  category: z.enum(MARK_CATEGORIES).optional(),
  limit: z.coerce.number().int().min(1).max(30).default(15),
});

const similarParams = z.object({ markId: z.string().uuid() });

const blockedSql = (userColumn: string): string =>
  `NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1::uuid AND b.blocked_id = ${userColumn}) OR (b.blocker_id = ${userColumn} AND b.blocked_id = $1::uuid))`;

/* ------------------------------------------------------------------ */
/* Building blocks (also used by /home)                                 */
/* ------------------------------------------------------------------ */

/** Loads full, privacy-shaped marks and keeps the ranking order of `ids`. */
async function loadMarksInOrder(ids: string[], viewerId: string): Promise<PublicMark[]> {
  if (ids.length === 0) return [];
  const result = await query<MarkRow>(`${markSelectSql("$1")} WHERE m.id = ANY($2::uuid[]) AND ${canViewMarkSql("$1")}`, [viewerId, ids]);
  const byId = new Map(result.rows.map((row) => [row.id, row]));
  const ordered = ids.map((id) => byId.get(id)).filter((row): row is MarkRow => row !== undefined);
  return serializeMarks(ordered, viewerId);
}

async function forYouMarks(viewerId: string, lat: number | undefined, lng: number | undefined, limit: number, offset: number): Promise<PublicMark[]> {
  const ranked = await query<{ id: string; score: number }>(
    `WITH my_cat AS (
       SELECT category, count(*)::float8 AS n FROM (
         SELECT m.category FROM marks m WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL
         UNION ALL
         SELECT m.category FROM mark_likes l JOIN marks m ON m.id = l.mark_id WHERE l.user_id = $1::uuid
       ) x GROUP BY category
     ), my_total AS (SELECT COALESCE(sum(n), 0)::float8 AS t FROM my_cat),
     my_follows AS (SELECT followee_id FROM follows WHERE follower_id = $1::uuid AND status = 'accepted')
     SELECT m.id,
       ( 0.35 * LEAST(ln((1 + m.like_count * 2 + m.comment_count * 3 + m.reshare_count * 4)::float8) / ln(101.0::float8), 1.0::float8)
       + 0.25 * COALESCE((SELECT n FROM my_cat WHERE category = m.category) / NULLIF((SELECT t FROM my_total), 0), 0)
       + CASE WHEN $2::float8 IS NULL OR m.hide_exact_location THEN 0
              ELSE 0.2 * exp(-ST_Distance(m.location, ST_SetSRID(ST_MakePoint($3::float8, $2::float8), 4326)::geography) / 10000.0) END
       + CASE WHEN EXISTS (SELECT 1 FROM follows f WHERE f.follower_id IN (SELECT followee_id FROM my_follows)
                             AND f.followee_id = m.owner_id AND f.status = 'accepted') THEN 0.1 ELSE 0 END
       + 0.1 * exp((-extract(epoch FROM (now() - m.created_at)) / 2592000.0)::float8)
       )::float8 AS score
       FROM marks m JOIN users o ON o.id = m.owner_id
      WHERE ${canViewMarkSql("$1")} AND m.visibility = 'public' AND m.owner_id <> $1::uuid
        AND m.created_at > now() - interval '180 days'
        AND NOT EXISTS (SELECT 1 FROM mark_likes l WHERE l.mark_id = m.id AND l.user_id = $1::uuid)
      ORDER BY score DESC, m.id LIMIT $4 OFFSET $5`,
    [viewerId, lat ?? null, lng ?? null, limit, offset],
  );
  return loadMarksInOrder(ranked.rows.map((r) => r.id), viewerId);
}

async function trendingMarks(viewerId: string, limit: number): Promise<PublicMark[]> {
  const ranked = await query<{ id: string }>(
    `SELECT m.id FROM marks m JOIN users o ON o.id = m.owner_id
      WHERE ${canViewMarkSql("$1")} AND m.visibility = 'public' AND m.created_at > now() - interval '14 days'
      ORDER BY (m.like_count * 2 + m.comment_count * 3 + m.reshare_count * 4 + 1)::float8
               / power((extract(epoch FROM (now() - m.created_at)) / 3600.0 + 2)::float8, 1.5::float8) DESC, m.id
      LIMIT $2`,
    [viewerId, limit],
  );
  return loadMarksInOrder(ranked.rows.map((r) => r.id), viewerId);
}

async function suggestedPeople(viewerId: string, limit: number) {
  const result = await query<{
    id: string;
    username: string;
    display_name: string;
    avatar_url: string | null;
    mutual: number;
    public_marks: number;
    followers: number;
  }>(
    `SELECT * FROM (
       SELECT u.id, u.username, u.display_name, u.avatar_url,
              (SELECT count(*)::int FROM follows f WHERE f.followee_id = u.id AND f.status = 'accepted'
                  AND f.follower_id IN (SELECT followee_id FROM follows WHERE follower_id = $1::uuid AND status = 'accepted')) AS mutual,
              (SELECT count(*)::int FROM marks m WHERE m.owner_id = u.id AND m.visibility = 'public' AND m.deleted_at IS NULL AND m.moderation_status = 'ok') AS public_marks,
              (SELECT count(*)::int FROM follows f WHERE f.followee_id = u.id AND f.status = 'accepted') AS followers
         FROM users u
        WHERE u.status = 'active' AND u.id <> $1::uuid
          AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1::uuid AND f.followee_id = u.id)
          AND ${blockedSql("u.id")}
     ) t
     WHERE t.public_marks >= 1
     ORDER BY t.mutual DESC, t.followers DESC, t.public_marks DESC, t.username
     LIMIT $2`,
    [viewerId, limit],
  );
  return result.rows.map((r) => ({
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    publicMarks: r.public_marks,
    followers: r.followers,
    reason: r.mutual > 0 ? `Followed by ${r.mutual} ${r.mutual === 1 ? "person" : "people"} you follow` : "Popular explorer",
  }));
}

async function recommendedHunts(viewerId: string, lat: number | undefined, lng: number | undefined, limit: number) {
  const result = await query<{
    id: string;
    title: string;
    description: string | null;
    cover_url: string | null;
    reveal_mode: string;
    hint_lat: number | null;
    hint_lng: number | null;
    area_hint_radius_m: number | null;
    owner_username: string;
    owner_display_name: string;
    players: number;
    checkpoints: number;
  }>(
    `SELECT * FROM (
       SELECT h.id, h.title, h.description, h.cover_url, h.reveal_mode,
              ST_Y(h.area_hint::geometry) AS hint_lat, ST_X(h.area_hint::geometry) AS hint_lng, h.area_hint_radius_m,
              ou.username AS owner_username, ou.display_name AS owner_display_name,
              (SELECT count(*)::int FROM hunt_members x WHERE x.hunt_id = h.id AND x.status = 'active' AND x.role <> 'owner') AS players,
              (SELECT count(*)::int FROM hunt_checkpoints c WHERE c.hunt_id = h.id) AS checkpoints,
              CASE WHEN $2::float8 IS NULL OR h.area_hint IS NULL THEN 0::float8
                   ELSE exp(-ST_Distance(h.area_hint, ST_SetSRID(ST_MakePoint($3::float8, $2::float8), 4326)::geography) / 50000.0) END AS near
         FROM hunts h JOIN users ou ON ou.id = h.owner_id
        WHERE h.visibility = 'open' AND h.status = 'active' AND h.deleted_at IS NULL AND h.moderation_status = 'ok'
          AND ou.status = 'active' AND h.owner_id <> $1::uuid
          AND NOT EXISTS (SELECT 1 FROM hunt_members hm WHERE hm.hunt_id = h.id AND hm.user_id = $1::uuid)
          AND ${blockedSql("h.owner_id")}
     ) t
     ORDER BY (t.near + 0.2 * ln((1 + t.players)::float8)) DESC, t.id
     LIMIT $4`,
    [viewerId, lat ?? null, lng ?? null, limit],
  );
  return result.rows.map((h) => ({
    id: h.id,
    title: h.title,
    description: h.description,
    coverUrl: h.cover_url,
    revealMode: h.reveal_mode,
    areaHint:
      h.hint_lat !== null && h.hint_lng !== null
        ? { lat: roundCoord(h.hint_lat), lng: roundCoord(h.hint_lng), radiusM: h.area_hint_radius_m }
        : null,
    owner: { username: h.owner_username, displayName: h.owner_display_name },
    counts: { players: h.players, checkpoints: h.checkpoints },
  }));
}

/* ------------------------------------------------------------------ */
/* Routes                                                               */
/* ------------------------------------------------------------------ */

recommendationsRouter.get(
  "/home",
  requireAuth,
  validate(pointQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { lat, lng } = getQuery<z.infer<typeof pointQuerySchema>>(req);
    const [forYou, trending, people, hunts] = await Promise.all([
      forYouMarks(me, lat, lng, 10, 0),
      trendingMarks(me, 6),
      suggestedPeople(me, 6),
      recommendedHunts(me, lat, lng, 5),
    ]);
    res.json({ forYou, trending, people, hunts });
  }),
);

recommendationsRouter.get(
  "/for-you",
  requireAuth,
  validate(forYouQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const q = getQuery<z.infer<typeof forYouQuerySchema>>(req);
    const items = await forYouMarks(req.auth!.userId, q.lat, q.lng, q.limit, q.offset);
    res.json({ items, nextOffset: items.length === q.limit && q.offset + q.limit <= 200 ? q.offset + q.limit : null });
  }),
);

recommendationsRouter.get(
  "/trending",
  requireAuth,
  validate(limitQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    res.json({ items: await trendingMarks(req.auth!.userId, getQuery<z.infer<typeof limitQuerySchema>>(req).limit) });
  }),
);

recommendationsRouter.get(
  "/people",
  requireAuth,
  validate(limitQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    res.json({ items: await suggestedPeople(req.auth!.userId, getQuery<z.infer<typeof limitQuerySchema>>(req).limit) });
  }),
);

recommendationsRouter.get(
  "/hunts",
  requireAuth,
  validate(pointQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const { lat, lng } = getQuery<z.infer<typeof pointQuerySchema>>(req);
    res.json({ items: await recommendedHunts(req.auth!.userId, lat, lng, 15) });
  }),
);

recommendationsRouter.get(
  "/places",
  requireAuth,
  validate(placesQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const q = getQuery<z.infer<typeof placesQuerySchema>>(req);
    const point = "ST_SetSRID(ST_MakePoint($2::float8, $3::float8), 4326)::geography";
    const params: unknown[] = [me, q.lng, q.lat, q.radius];
    let categorySql = "";
    if (q.category) {
      params.push(q.category);
      categorySql = `AND m.category = $${params.length}`;
    }
    params.push(q.limit);

    const result = await query<{
      name: string;
      marks: number;
      people: number;
      likes: number;
      lat: number;
      lng: number;
      category: string;
    }>(
      `SELECT min(m.place_name) AS name, count(*)::int AS marks, count(DISTINCT m.owner_id)::int AS people, sum(m.like_count)::int AS likes,
              ST_Y(ST_Centroid(ST_Collect(m.location::geometry))) AS lat, ST_X(ST_Centroid(ST_Collect(m.location::geometry))) AS lng,
              mode() WITHIN GROUP (ORDER BY m.category) AS category
         FROM marks m JOIN users o ON o.id = m.owner_id
        WHERE ${canViewMarkSql("$1")} AND m.visibility = 'public' AND m.hide_exact_location = FALSE AND ${locationSearchableSql("$1")}
          AND m.place_name IS NOT NULL AND ST_DWithin(m.location, ${point}, $4::float8) ${categorySql}
        GROUP BY lower(m.place_name)
       HAVING count(DISTINCT m.owner_id) >= 2
        ORDER BY people DESC, marks DESC, name
        LIMIT $${params.length}`,
      params,
    );
    res.json({
      items: result.rows.map((p) => ({
        name: p.name,
        category: p.category,
        marks: p.marks,
        people: p.people,
        likes: p.likes,
        location: { lat: roundCoord(p.lat), lng: roundCoord(p.lng) },
      })),
    });
  }),
);

recommendationsRouter.get(
  "/similar/:markId",
  requireAuth,
  validate(similarParams, "params"),
  validate(limitQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { markId } = getParams<z.infer<typeof similarParams>>(req);
    const { limit } = getQuery<z.infer<typeof limitQuerySchema>>(req);
    await assertCanViewMark(markId, me);

    const ranked = await query<{ id: string }>(
      `SELECT m.id
         FROM marks m JOIN users o ON o.id = m.owner_id
         CROSS JOIN (SELECT category, tags FROM marks WHERE id = $2::uuid) b
        WHERE ${canViewMarkSql("$1")} AND m.visibility = 'public' AND m.id <> $2::uuid AND (m.category = b.category OR m.tags && b.tags)
        ORDER BY (CASE WHEN m.category = b.category THEN 0.4 ELSE 0 END
                + LEAST(cardinality(ARRAY(SELECT unnest(m.tags) INTERSECT SELECT unnest(b.tags))) * 0.15, 0.45)
                + 0.15 * LEAST(ln((1 + m.like_count)::float8) / ln(51.0::float8), 1.0::float8)) DESC, m.created_at DESC
        LIMIT $3`,
      [me, markId, limit],
    );
    res.json({ items: await loadMarksInOrder(ranked.rows.map((r) => r.id), me) });
  }),
);

recommendationsRouter.get(
  "/categories",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query<{ category: string; n: number }>(
      `SELECT m.category, count(*)::int AS n
         FROM marks m JOIN users o ON o.id = m.owner_id
        WHERE ${canViewMarkSql("$1")} AND m.visibility = 'public' AND m.created_at > now() - interval '30 days'
        GROUP BY m.category ORDER BY n DESC`,
      [req.auth!.userId],
    );
    const counts = new Map(result.rows.map((r) => [r.category, r.n]));
    res.json({ items: MARK_CATEGORIES.map((category) => ({ category, recentMarks: counts.get(category) ?? 0 })) });
  }),
);

// File: server/src/modules/recommendations/recommendations.ts
// End of file