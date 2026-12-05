/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/feed/feed.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The feed: serves the ranked lists of marks (Home, Following, Trending), the "show less" choices, and the member's control over what the feed has learned about them.
 *   Mounted at /api/v1/feed. The scoring itself is in lib/ranking.ts; this file finds candidates and loads the signals from the database.
 *
 * DETAILED EXPLANATION:
 *   ROUTES (all JSON; * = signed in required)
 *     GET  /home *        personalised feed. Query: limit (1-30, default 12), cursor, and optionally lat + lng (the viewer's rough location, used only for this request).
 *     GET  /following *   marks of people the viewer follows, almost chronological.
 *     GET  /trending      what is trending now (works for visitors too; personal exclusions apply when signed in).
 *       Each returns {items: [{mark, why}], nextCursor}. "why" is a short privacy-safe reason or null.
 *     GET  /feedback *    my "show less" choices.        POST /feedback * and POST /feedback/undo *   add or remove one (kind + target).
 *     GET  /interests *   what the feed learned about me (top categories and tags).     DELETE /interests *   forget it (the engine then ignores everything I did before now).
 *     GET  /admin/explain/:markId   (admin with stats.read) the score parts of a mark as one viewer would get them, for tuning. Only for marks that viewer may see.
 *   HOW A PAGE IS BUILT: (1) load the viewer's profile (who they follow, past interactions, interests, "show less" choices); (2) gather about 250 CANDIDATE marks from five sources
 *   (following, trending, nearby, interest, exploration), every one filtered by the normal mark privacy rule canViewMarkSql; (3) load signals for the candidates in ONE query (photos,
 *   engagement in the last 48 hours, open reports, followers, friends who engaged); (4) score and order with lib/ranking.ts; (5) cut the page and re-fetch exactly those marks WITH the
 *   privacy rule again, so a mark made private a moment ago can never be shown from a cached list.
 *   PAGING: a cursor holds {offset, seed, asOf}. The same seed and asOf give the same order, and marks created after asOf are ignored, so scrolling shows a stable list without
 *   repeats. The ordered list (up to 200 items) is kept in memory for 5 minutes per viewer to make the next pages fast; it contains only ids and reasons.
 *   PRIVACY: location is rounded to about 1 km, used only inside the request and never stored or logged (the request logger records paths only). Hidden-location marks never match the
 *   "nearby" source and never earn a proximity score. "Friends engaged" is used as a COUNT only. Learned interests are visible and erasable by their owner only.
 *
 * CONNECTS TO: lib/ranking.ts, lib/visibility.ts, lib/mark-view.ts, middleware, db tables user_interests and feed_feedback (migration 007).
 *
 * AI NOTE: Every candidate query MUST contain canViewMarkSql. Do not put names, coordinates or exact signals into "why". Keep the final re-fetch with canViewMarkSql.
 */
import { randomBytes } from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import { HttpError, asyncHandler, optionalAuth, requireAdmin, requireAuth, requirePermission, validate, writeLimiter } from "../../middleware/security-middleware";
import { MARK_CATEGORIES, markSelectSql, serializeMarks, type MarkRow } from "../../lib/mark-view";
import { assertCanViewMark, canViewMarkSql, locationSearchableSql } from "../../lib/visibility";
import {
  assembleFeed,
  rankCandidates,
  scoreCandidate,
  type Candidate,
  type FeedKind,
  type SourceTag,
  type ViewerProfile,
} from "../../lib/ranking";

export const feedRouter = Router();

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;
const getBody = <T>(req: Request): T => req.body as unknown as T;

const FEED_DEPTH = 200;
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX_ENTRIES = 300;
const INTEREST_TTL_MS = 6 * 3_600_000;
const INTEREST_WINDOW_DAYS = 90;
const INTERACTION_WINDOW_DAYS = 60;
const MAX_FEEDBACK_ROWS = 500;

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const feedQuery = z.object({
  limit: z.coerce.number().int().min(1).max(30).default(12),
  cursor: z.string().max(300).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});

const cursorSchema = z.object({ o: z.number().int().min(0).max(1000), s: z.string().regex(/^[a-f0-9]{8}$/), a: z.number().int().positive() });

const feedbackSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("hide_mark"), target: z.string().uuid() }).strict(),
  z.object({ kind: z.literal("less_author"), target: z.string().uuid() }).strict(),
  z.object({ kind: z.literal("less_category"), target: z.enum(MARK_CATEGORIES) }).strict(),
  z.object({ kind: z.literal("less_tag"), target: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,29}$/) }).strict(),
]);

const markParams = z.object({ markId: z.string().uuid() });
const explainQuery = z.object({ viewerId: z.string().uuid().optional() });

/* ------------------------------------------------------------------ */
/* Cursor                                                               */
/* ------------------------------------------------------------------ */

function encodeFeedCursor(value: { o: number; s: string; a: number }): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function decodeFeedCursor(raw: string | undefined): { o: number; s: string; a: number } | null {
  if (!raw) return null;
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")));
  } catch {
    throw new HttpError(400, "Invalid page cursor.", "bad_cursor");
  }
}

/* ------------------------------------------------------------------ */
/* Viewer profile                                                       */
/* ------------------------------------------------------------------ */

interface Interests {
  categoryWeights: Record<string, number>;
  tagWeights: Record<string, number>;
  resetAt: Date | null;
}

function emptyProfile(userId: string | null, location: { lat: number; lng: number } | null): ViewerProfile {
  return {
    userId,
    following: new Map(),
    authorInteractions: new Map(),
    categoryWeights: {},
    tagWeights: {},
    hiddenMarks: new Set(),
    lessAuthors: new Set(),
    lessCategories: new Set(),
    lessTags: new Set(),
    location,
  };
}

/** Recalculates the member's interests from their own activity (newest counts most, half-life 30 days) and stores the result. */
async function recomputeInterests(userId: string, resetAt: Date | null): Promise<Interests> {
  const windowStart = new Date(Date.now() - INTEREST_WINDOW_DAYS * 86_400_000);
  const since = resetAt && resetAt > windowStart ? resetAt : windowStart;

  const result = await query<{ category: string; tags: string[]; w: number; t: Date }>(
    `SELECT m.category, m.tags, e.w::float AS w, e.t
       FROM (
         SELECT mark_id, created_at AS t, 1.0 AS w FROM mark_likes WHERE user_id = $1::uuid AND created_at > $2::timestamptz
         UNION ALL SELECT mark_id, created_at, 1.5 FROM mark_comments WHERE author_id = $1::uuid AND deleted_at IS NULL AND created_at > $2::timestamptz
         UNION ALL SELECT mark_id, created_at, 2.0 FROM mark_reshares WHERE user_id = $1::uuid AND created_at > $2::timestamptz
         UNION ALL SELECT cm.mark_id, cm.added_at, 3.0 FROM collection_marks cm JOIN collections c ON c.id = cm.collection_id WHERE c.owner_id = $1::uuid AND cm.added_at > $2::timestamptz
         UNION ALL SELECT id, created_at, 1.0 FROM marks WHERE owner_id = $1::uuid AND deleted_at IS NULL AND created_at > $2::timestamptz
       ) e JOIN marks m ON m.id = e.mark_id
      ORDER BY e.t DESC LIMIT 2000`,
    [userId, since.toISOString()],
  );

  const categories: Record<string, number> = {};
  const tags: Record<string, number> = {};
  const now = Date.now();
  for (const row of result.rows) {
    const ageDays = Math.max(0, (now - new Date(row.t).getTime()) / 86_400_000);
    const weight = row.w * Math.pow(0.5, ageDays / 30);
    categories[row.category] = (categories[row.category] ?? 0) + weight;
    for (const tag of row.tags ?? []) tags[tag] = (tags[tag] ?? 0) + weight;
  }

  const normalise = (source: Record<string, number>, keep: number): Record<string, number> => {
    const entries = Object.entries(source)
      .sort((a, b) => b[1] - a[1])
      .slice(0, keep);
    const max = entries[0]?.[1] ?? 0;
    if (max <= 0) return {};
    return Object.fromEntries(entries.map(([key, value]) => [key, Math.round((value / max) * 1000) / 1000]));
  };
  const categoryWeights = normalise(categories, 8);
  const tagWeights = normalise(tags, 30);

  await query(
    `INSERT INTO user_interests (user_id, category_weights, tag_weights, computed_at)
     VALUES ($1, $2::jsonb, $3::jsonb, now())
     ON CONFLICT (user_id) DO UPDATE SET category_weights = EXCLUDED.category_weights, tag_weights = EXCLUDED.tag_weights, computed_at = now()`,
    [userId, JSON.stringify(categoryWeights), JSON.stringify(tagWeights)],
  );
  return { categoryWeights, tagWeights, resetAt };
}

async function loadInterests(userId: string): Promise<Interests> {
  const cached = await query<{ category_weights: Record<string, number>; tag_weights: Record<string, number>; computed_at: Date; reset_at: Date | null }>(
    "SELECT category_weights, tag_weights, computed_at, reset_at FROM user_interests WHERE user_id = $1",
    [userId],
  );
  const row = cached.rows[0];
  if (row && Date.now() - new Date(row.computed_at).getTime() < INTEREST_TTL_MS) {
    return { categoryWeights: row.category_weights ?? {}, tagWeights: row.tag_weights ?? {}, resetAt: row.reset_at };
  }
  return recomputeInterests(userId, row?.reset_at ?? null);
}

async function loadProfile(viewerId: string | null, location: { lat: number; lng: number } | null): Promise<ViewerProfile> {
  const profile = emptyProfile(viewerId, location);
  if (!viewerId) return profile;

  const interests = await loadInterests(viewerId);
  const windowStart = new Date(Date.now() - INTERACTION_WINDOW_DAYS * 86_400_000);
  const since = interests.resetAt && interests.resetAt > windowStart ? interests.resetAt : windowStart;

  const [follows, interactions, feedback] = await Promise.all([
    query<{ id: string; mutual: boolean }>(
      `SELECT f.followee_id AS id,
              EXISTS (SELECT 1 FROM follows b WHERE b.follower_id = f.followee_id AND b.followee_id = f.follower_id AND b.status = 'accepted') AS mutual
         FROM follows f WHERE f.follower_id = $1::uuid AND f.status = 'accepted' LIMIT 3000`,
      [viewerId],
    ),
    query<{ id: string; n: number }>(
      `SELECT m.owner_id AS id, count(*)::int AS n
         FROM (
           SELECT mark_id FROM mark_likes WHERE user_id = $1::uuid AND created_at > $2::timestamptz
           UNION ALL SELECT mark_id FROM mark_comments WHERE author_id = $1::uuid AND deleted_at IS NULL AND created_at > $2::timestamptz
           UNION ALL SELECT mark_id FROM mark_reshares WHERE user_id = $1::uuid AND created_at > $2::timestamptz
           UNION ALL SELECT cm.mark_id FROM collection_marks cm JOIN collections c ON c.id = cm.collection_id WHERE c.owner_id = $1::uuid AND cm.added_at > $2::timestamptz
         ) i JOIN marks m ON m.id = i.mark_id
        GROUP BY m.owner_id ORDER BY n DESC LIMIT 500`,
      [viewerId, since.toISOString()],
    ),
    query<{ kind: string; target_key: string }>("SELECT kind, target_key FROM feed_feedback WHERE user_id = $1::uuid", [viewerId]),
  ]);

  for (const row of follows.rows) profile.following.set(row.id, row.mutual);
  for (const row of interactions.rows) profile.authorInteractions.set(row.id, row.n);
  for (const row of feedback.rows) {
    if (row.kind === "hide_mark") profile.hiddenMarks.add(row.target_key);
    else if (row.kind === "less_author") profile.lessAuthors.add(row.target_key);
    else if (row.kind === "less_category") profile.lessCategories.add(row.target_key);
    else if (row.kind === "less_tag") profile.lessTags.add(row.target_key);
  }
  profile.categoryWeights = interests.categoryWeights;
  profile.tagWeights = interests.tagWeights;
  return profile;
}

/* ------------------------------------------------------------------ */
/* Candidates and signals                                               */
/* ------------------------------------------------------------------ */

interface Pooled {
  row: MarkRow;
  sources: Set<SourceTag>;
}

interface Metric {
  id: string;
  photos: number;
  likes_w: number;
  comments_w: number;
  reshares_w: number;
  saves_w: number;
  saves_total: number;
  open_reports: number;
  followers: number;
  owner_verified: boolean;
  friends_engaged: number;
}

async function generateCandidates(
  viewerId: string | null,
  kind: FeedKind,
  profile: ViewerProfile,
  opts: { asOf: number; seed: string },
): Promise<Map<string, Pooled>> {
  const pool = new Map<string, Pooled>();
  const add = (rows: MarkRow[], tag: SourceTag): void => {
    for (const row of rows) {
      const existing = pool.get(row.id);
      if (existing) existing.sources.add(tag);
      else pool.set(row.id, { row, sources: new Set<SourceTag>([tag]) });
    }
  };
  const asOfIso = new Date(opts.asOf).toISOString();
  const notOwn = viewerId ? "AND m.owner_id <> $1::uuid" : "";
  const jobs: Array<Promise<void>> = [];
  const run = (sql: string, params: unknown[], tag: SourceTag): void => {
    jobs.push(query<MarkRow>(sql, params).then((result) => add(result.rows, tag)));
  };

  if (viewerId && (kind === "home" || kind === "following")) {
    run(
      `${markSelectSql("$1")}
        WHERE ${canViewMarkSql("$1")} AND m.owner_id <> $1::uuid
          AND m.created_at <= $2::timestamptz AND m.created_at > $2::timestamptz - interval '30 days'
          AND m.owner_id IN (SELECT followee_id FROM follows WHERE follower_id = $1::uuid AND status = 'accepted')
        ORDER BY m.created_at DESC, m.id DESC LIMIT ${kind === "following" ? 200 : 80}`,
      [viewerId, asOfIso],
      "following",
    );
  }

  if (kind === "home" || kind === "trending") {
    run(
      `${markSelectSql("$1")}
        WHERE ${canViewMarkSql("$1")} AND m.visibility = 'public' ${notOwn}
          AND m.created_at <= $2::timestamptz AND m.created_at > $2::timestamptz - interval '14 days'
        ORDER BY (m.like_count + 3 * m.comment_count + 4 * m.reshare_count + 1)
                 / power(extract(epoch from ($2::timestamptz - m.created_at)) / 3600 + 2, 1.5) DESC, m.id DESC
        LIMIT ${kind === "trending" ? 200 : 100}`,
      [viewerId, asOfIso],
      "trending",
    );
  }

  if (kind === "home" && profile.location) {
    run(
      `${markSelectSql("$1")}
        WHERE ${canViewMarkSql("$1")} AND m.visibility = 'public' AND ${locationSearchableSql("$1")} ${notOwn}
          AND m.created_at <= $2::timestamptz AND m.created_at > $2::timestamptz - interval '60 days'
          AND ST_DWithin(m.location, ST_SetSRID(ST_MakePoint($3::float8, $4::float8), 4326)::geography, 50000)
        ORDER BY m.created_at DESC, m.id DESC LIMIT 60`,
      [viewerId, asOfIso, profile.location.lng, profile.location.lat],
      "nearby",
    );
  }

  if (kind === "home") {
    const topCategories = Object.keys(profile.categoryWeights).slice(0, 3);
    const topTags = Object.entries(profile.tagWeights)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tag]) => tag);
    if (topCategories.length > 0 || topTags.length > 0) {
      run(
        `${markSelectSql("$1")}
          WHERE ${canViewMarkSql("$1")} AND m.visibility = 'public' ${notOwn}
            AND m.created_at <= $2::timestamptz AND m.created_at > $2::timestamptz - interval '60 days'
            AND (m.category = ANY($3::text[]) OR m.tags && $4::text[])
          ORDER BY m.like_count DESC, m.created_at DESC, m.id DESC LIMIT 80`,
        [viewerId, asOfIso, topCategories, topTags],
        "interest",
      );
    }
    run(
      `${markSelectSql("$1")}
        WHERE ${canViewMarkSql("$1")} AND m.visibility = 'public' ${notOwn}
          AND m.created_at <= $2::timestamptz AND m.created_at > $2::timestamptz - interval '48 hours' AND m.like_count <= 3
        ORDER BY md5(m.id::text || $3::text), m.id LIMIT 40`,
      [viewerId, asOfIso, opts.seed],
      "explore",
    );
  }

  await Promise.all(jobs);
  return pool;
}

async function loadMetrics(ids: string[], viewerId: string | null, asOf: number): Promise<Map<string, Metric>> {
  const map = new Map<string, Metric>();
  if (ids.length === 0) return map;
  const windowStart = new Date(asOf - 48 * 3_600_000).toISOString();

  const result = await query<Metric>(
    `SELECT m.id,
        (SELECT count(*)::int FROM mark_media mm WHERE mm.mark_id = m.id) AS photos,
        COALESCE((SELECT sum(CASE WHEN u.created_at > now() - interval '1 day' THEN 0.5 ELSE 1 END)
                    FROM mark_likes l JOIN users u ON u.id = l.user_id
                   WHERE l.mark_id = m.id AND l.created_at > $2::timestamptz), 0)::float AS likes_w,
        COALESCE((SELECT sum(CASE WHEN u.created_at > now() - interval '1 day' THEN 0.5 ELSE 1 END)
                    FROM (SELECT DISTINCT c.author_id FROM mark_comments c
                           WHERE c.mark_id = m.id AND c.deleted_at IS NULL AND c.created_at > $2::timestamptz) ca
                    JOIN users u ON u.id = ca.author_id), 0)::float AS comments_w,
        COALESCE((SELECT sum(CASE WHEN u.created_at > now() - interval '1 day' THEN 0.5 ELSE 1 END)
                    FROM mark_reshares r JOIN users u ON u.id = r.user_id
                   WHERE r.mark_id = m.id AND r.created_at > $2::timestamptz), 0)::float AS reshares_w,
        COALESCE((SELECT count(DISTINCT c.owner_id) FROM collection_marks cm JOIN collections c ON c.id = cm.collection_id
                   WHERE cm.mark_id = m.id AND cm.added_at > $2::timestamptz), 0)::float AS saves_w,
        (SELECT count(DISTINCT c.owner_id) FROM collection_marks cm JOIN collections c ON c.id = cm.collection_id WHERE cm.mark_id = m.id)::int AS saves_total,
        (SELECT count(*)::int FROM reports r WHERE r.target_type = 'mark' AND r.target_id = m.id AND r.status = 'open') AS open_reports,
        (SELECT count(*)::int FROM follows f WHERE f.followee_id = m.owner_id AND f.status = 'accepted') AS followers,
        (o.email_verified_at IS NOT NULL) AS owner_verified,
        CASE WHEN $3::uuid IS NULL THEN 0 ELSE
          (SELECT count(*)::int FROM follows vf
            WHERE vf.follower_id = $3::uuid AND vf.status = 'accepted'
              AND (EXISTS (SELECT 1 FROM mark_likes l2 WHERE l2.mark_id = m.id AND l2.user_id = vf.followee_id)
                OR EXISTS (SELECT 1 FROM mark_comments c2 WHERE c2.mark_id = m.id AND c2.author_id = vf.followee_id AND c2.deleted_at IS NULL)))
        END AS friends_engaged
       FROM marks m JOIN users o ON o.id = m.owner_id
      WHERE m.id = ANY($1::uuid[])`,
    [ids, windowStart, viewerId],
  );
  for (const row of result.rows) map.set(row.id, row);
  return map;
}

function toCandidate(pooled: Pooled, metric: Metric | undefined): Candidate {
  const r = pooled.row;
  return {
    id: r.id,
    ownerId: r.owner_id,
    category: r.category,
    tags: r.tags ?? [],
    createdAt: new Date(r.created_at).getTime(),
    hideExactLocation: r.hide_exact_location,
    lat: r.lat,
    lng: r.lng,
    descriptionLength: r.description?.length ?? 0,
    titleLength: r.title.length,
    hasPlaceName: Boolean(r.place_name),
    hasTrail: r.has_trail,
    photos: metric?.photos ?? 0,
    likes: r.like_count,
    comments: r.comment_count,
    reshares: r.reshare_count,
    saves: metric?.saves_total ?? 0,
    recentLikes: metric?.likes_w ?? 0,
    recentComments: metric?.comments_w ?? 0,
    recentReshares: metric?.reshares_w ?? 0,
    recentSaves: metric?.saves_w ?? 0,
    openReports: metric?.open_reports ?? 0,
    ownerFollowers: metric?.followers ?? 0,
    ownerVerified: metric?.owner_verified ?? false,
    friendsEngaged: metric?.friends_engaged ?? 0,
    sources: [...pooled.sources],
  };
}

/* ------------------------------------------------------------------ */
/* Building and caching the ordered list                                */
/* ------------------------------------------------------------------ */

export interface FeedEntry {
  id: string;
  why: string | null;
}

export interface FeedBuildOptions {
  asOf: number;
  seed: string;
  location?: { lat: number; lng: number } | null;
  depth?: number;
}

/** Builds the ordered list of mark ids (with reasons) for one viewer. Exported for the tests. */
export async function buildFeedIds(viewerId: string | null, kind: FeedKind, opts: FeedBuildOptions): Promise<FeedEntry[]> {
  const profile = await loadProfile(viewerId, opts.location ?? null);
  const pool = await generateCandidates(viewerId, kind, profile, opts);
  const metrics = await loadMetrics([...pool.keys()], viewerId, opts.asOf);
  const candidates = [...pool.values()].map((p) => toCandidate(p, metrics.get(p.row.id)));
  const rankOptions = { kind, asOf: opts.asOf, seed: opts.seed };
  const scored = rankCandidates(candidates, profile, rankOptions);
  return assembleFeed(scored, rankOptions, opts.depth ?? FEED_DEPTH).map((s) => ({ id: s.id, why: s.reason }));
}

const cache = new Map<string, { at: number; entries: FeedEntry[] }>();

function cacheKey(viewerId: string | null, kind: FeedKind, opts: FeedBuildOptions): string {
  const place = opts.location ? `${opts.location.lat.toFixed(2)},${opts.location.lng.toFixed(2)}` : "-";
  return `${viewerId ?? "anon"}|${kind}|${opts.seed}|${opts.asOf}|${place}`;
}

async function getRankedIds(viewerId: string | null, kind: FeedKind, opts: FeedBuildOptions): Promise<FeedEntry[]> {
  const key = cacheKey(viewerId, kind, opts);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.entries;

  const entries = await buildFeedIds(viewerId, kind, opts);
  cache.set(key, { at: Date.now(), entries });
  if (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return entries;
}

function clearViewerCache(viewerId: string): void {
  for (const key of cache.keys()) if (key.startsWith(`${viewerId}|`)) cache.delete(key);
}

/** Fetches exactly these marks WITH the privacy rule applied again, in the given order. Marks that are no longer visible are dropped. */
async function fetchMarksOrdered(ids: string[], viewerId: string | null): Promise<MarkRow[]> {
  if (ids.length === 0) return [];
  const result = await query<MarkRow>(`${markSelectSql("$1")} WHERE m.id = ANY($2::uuid[]) AND ${canViewMarkSql("$1")}`, [viewerId, ids]);
  const byId = new Map(result.rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter((row): row is MarkRow => row !== undefined);
}

const roundArea = (value: number): number => Math.round(value * 100) / 100;

async function servePage(req: Request, res: import("express").Response, kind: FeedKind): Promise<void> {
  const viewerId = req.auth?.userId ?? null;
  const qy = getQuery<z.infer<typeof feedQuery>>(req);
  const cursor = decodeFeedCursor(qy.cursor);
  const seed = cursor?.s ?? randomBytes(4).toString("hex");
  const asOf = cursor?.a ?? Math.floor(Date.now() / 60_000) * 60_000;
  const offset = cursor?.o ?? 0;
  // Location is rounded to about 1 km, used only in this request and never stored.
  const location = qy.lat !== undefined && qy.lng !== undefined ? { lat: roundArea(qy.lat), lng: roundArea(qy.lng) } : null;

  const ranked = await getRankedIds(viewerId, kind, { asOf, seed, location });
  const slice = ranked.slice(offset, offset + qy.limit);
  const rows = await fetchMarksOrdered(
    slice.map((entry) => entry.id),
    viewerId,
  );
  const marks = await serializeMarks(rows, viewerId);
  const why = new Map(slice.map((entry) => [entry.id, entry.why]));

  const nextOffset = offset + qy.limit;
  res.json({
    items: marks.map((mark) => ({ mark, why: why.get(mark.id) ?? null })),
    nextCursor: nextOffset < ranked.length ? encodeFeedCursor({ o: nextOffset, s: seed, a: asOf }) : null,
  });
}

/* ------------------------------------------------------------------ */
/* Routes: feeds                                                        */
/* ------------------------------------------------------------------ */

feedRouter.get(
  "/home",
  requireAuth,
  validate(feedQuery, "query"),
  asyncHandler(async (req, res) => servePage(req, res, "home")),
);

feedRouter.get(
  "/following",
  requireAuth,
  validate(feedQuery, "query"),
  asyncHandler(async (req, res) => servePage(req, res, "following")),
);

feedRouter.get(
  "/trending",
  optionalAuth,
  validate(feedQuery, "query"),
  asyncHandler(async (req, res) => servePage(req, res, "trending")),
);

/* ------------------------------------------------------------------ */
/* Routes: "show less" choices                                          */
/* ------------------------------------------------------------------ */

feedRouter.get(
  "/feedback",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const result = await query<{ id: string; kind: string; target_key: string; created_at: Date; author_username: string | null; mark_title: string | null }>(
      `SELECT f.id::text AS id, f.kind, f.target_key, f.created_at,
              CASE WHEN f.kind = 'less_author' THEN (SELECT u.username::text FROM users u WHERE u.id = f.target_key::uuid) END AS author_username,
              CASE WHEN f.kind = 'hide_mark' THEN
                (SELECT m.title FROM marks m JOIN users o ON o.id = m.owner_id WHERE m.id = f.target_key::uuid AND ${canViewMarkSql("$1")}) END AS mark_title
         FROM feed_feedback f WHERE f.user_id = $1::uuid ORDER BY f.created_at DESC LIMIT 200`,
      [me],
    );
    res.json({
      items: result.rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        target: row.target_key,
        authorUsername: row.author_username,
        markTitle: row.mark_title,
        createdAt: row.created_at,
      })),
    });
  }),
);

feedRouter.post(
  "/feedback",
  requireAuth,
  writeLimiter,
  validate(feedbackSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const body = getBody<z.infer<typeof feedbackSchema>>(req);

    if (body.kind === "hide_mark") await assertCanViewMark(body.target, me);
    if (body.kind === "less_author") {
      if (body.target === me) throw new HttpError(400, "You cannot show less of yourself.", "bad_request");
      const exists = await query("SELECT 1 FROM users WHERE id = $1 AND status = 'active'", [body.target]);
      if (!exists.rowCount) throw new HttpError(404, "User not found.", "not_found");
    }
    const count = await query<{ n: number }>("SELECT count(*)::int AS n FROM feed_feedback WHERE user_id = $1", [me]);
    if ((count.rows[0]?.n ?? 0) >= MAX_FEEDBACK_ROWS) throw new HttpError(400, "You have reached the limit of feed choices. Remove some first.", "limit_reached");

    await query("INSERT INTO feed_feedback (user_id, kind, target_key) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [me, body.kind, body.target]);
    clearViewerCache(me);
    res.status(201).json({ saved: true });
  }),
);

feedRouter.post(
  "/feedback/undo",
  requireAuth,
  writeLimiter,
  validate(feedbackSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const body = getBody<z.infer<typeof feedbackSchema>>(req);
    const removed = await query("DELETE FROM feed_feedback WHERE user_id = $1 AND kind = $2 AND target_key = $3", [me, body.kind, body.target]);
    clearViewerCache(me);
    res.json({ removed: (removed.rowCount ?? 0) > 0 });
  }),
);

/* ------------------------------------------------------------------ */
/* Routes: what the feed learned                                        */
/* ------------------------------------------------------------------ */

feedRouter.get(
  "/interests",
  requireAuth,
  asyncHandler(async (req, res) => {
    const interests = await loadInterests(req.auth!.userId);
    const toList = (weights: Record<string, number>) =>
      Object.entries(weights)
        .sort((a, b) => b[1] - a[1])
        .map(([key, weight]) => ({ key, weight }));
    res.json({ categories: toList(interests.categoryWeights), tags: toList(interests.tagWeights), resetAt: interests.resetAt });
  }),
);

feedRouter.delete(
  "/interests",
  requireAuth,
  writeLimiter,
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    await query(
      `INSERT INTO user_interests (user_id, category_weights, tag_weights, computed_at, reset_at)
       VALUES ($1, '{}'::jsonb, '{}'::jsonb, now(), now())
       ON CONFLICT (user_id) DO UPDATE SET category_weights = '{}'::jsonb, tag_weights = '{}'::jsonb, computed_at = now(), reset_at = now()`,
      [me],
    );
    clearViewerCache(me);
    res.json({ forgotten: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Route: explain (admins, for tuning)                                  */
/* ------------------------------------------------------------------ */

feedRouter.get(
  "/admin/explain/:markId",
  requireAuth,
  requireAdmin,
  requirePermission("stats.read"),
  validate(markParams, "params"),
  validate(explainQuery, "query"),
  asyncHandler(async (req, res) => {
    const { markId } = getParams<z.infer<typeof markParams>>(req);
    const viewerId = getQuery<z.infer<typeof explainQuery>>(req).viewerId ?? req.auth!.userId;
    const asOf = Date.now();

    // Only marks that THIS viewer may see can be explained: an admin cannot use this to probe private marks.
    const rows = await query<MarkRow>(`${markSelectSql("$1")} WHERE m.id = $2::uuid AND ${canViewMarkSql("$1")}`, [viewerId, markId]);
    const row = rows.rows[0];
    if (!row) throw new HttpError(404, "Mark not found.", "not_found");

    const profile = await loadProfile(viewerId, null);
    const metrics = await loadMetrics([markId], viewerId, asOf);
    const candidate = toCandidate({ row, sources: new Set<SourceTag>(["trending"]) }, metrics.get(markId));
    const home = scoreCandidate(candidate, profile, { kind: "home", asOf, seed: "explain" });
    const trending = scoreCandidate(candidate, profile, { kind: "trending", asOf, seed: "explain" });
    const rounded = (parts: Record<string, number>) => Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v * 1000) / 1000]));

    res.json({
      markId,
      viewerId,
      eligible: home !== null,
      home: home ? { score: Math.round(home.score * 10_000) / 10_000, reason: home.reason, parts: rounded({ ...home.parts }) } : null,
      trending: trending ? { score: Math.round(trending.score * 10_000) / 10_000, parts: rounded({ ...trending.parts }) } : null,
      signals: {
        photos: candidate.photos,
        totals: { likes: candidate.likes, comments: candidate.comments, reshares: candidate.reshares, saves: candidate.saves },
        last48h: { likes: candidate.recentLikes, comments: candidate.recentComments, reshares: candidate.recentReshares, saves: candidate.recentSaves },
        openReports: candidate.openReports,
        ownerFollowers: candidate.ownerFollowers,
      },
    });
  }),
);

// File: server/src/modules/feed/feed.ts
// End of file