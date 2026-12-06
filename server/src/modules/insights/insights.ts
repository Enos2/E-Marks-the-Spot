/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/insights/insights.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Creator Insights: a private summary of how a member's OWN marks perform, so they can see what works. Mounted at /api/v1/insights.
 *
 * DETAILED EXPLANATION:
 *   ROUTES (signed in required; every number is about the caller's own marks)
 *     GET /overview?days=7|14|30     totals, a day-by-day series, the previous period for comparison, the top 5 marks, which categories do best, and an hour-of-day activity profile.
 *     GET /marks/:markId?days=...    the same for ONE mark of the caller (404 for anyone else's mark), plus friendly tips for getting it seen.
 *   WHAT IS COUNTED
 *     views / opens   how often the mark was SHOWN in a feed and OPENED from a feed (the anonymous hourly counters, mark_feed_hourly). Direct visits to the mark page and shares are not
 *                     counted. These counters are kept for 14 days only, so "previous period" for views and opens exists only for the 7-day view.
 *     likes, comments, reshares   by OTHER people only (the member's own likes and comments are ignored). Comments exclude deleted ones.
 *     saves           how many times other people put the mark in one of their collections (the NUMBER only: nobody learns who, and private collections are counted the same way).
 *     newFollowers    people who started following the member in the period (accepted follows only).
 *   PRIVACY: only totals and counts are returned. No names, no lists of who liked, saved or viewed. Marks in the trash are ignored. Days are in the Africa/Nairobi time zone (INSIGHTS_TZ).
 *   TIPS: generic good-practice advice (add a photo, write a story, add tags, private marks are not in feeds...). They never reveal ranking weights.
 *
 * CONNECTS TO: db tables marks, mark_feed_hourly (migration 008), mark_likes, mark_comments, mark_reshares, collection_marks, collections, follows.
 *
 * AI NOTE: Every query is scoped by m.owner_id = the caller. Never return per-person data from this module. Keep the "own actions are ignored" conditions.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import { HttpError, asyncHandler, requireAuth, validate } from "../../middleware/security-middleware";

export const insightsRouter = Router();

export const INSIGHTS_TZ = "Africa/Nairobi";
const FEED_COUNTER_DAYS = 14;

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;

const periodQuery = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => [7, 14, 30].includes(value), "days must be 7, 14 or 30")
    .default(14),
});
const markParams = z.object({ markId: z.string().uuid() });

/* ------------------------------------------------------------------ */
/* Types and small helpers                                              */
/* ------------------------------------------------------------------ */

export interface Totals {
  views: number;
  opens: number;
  likes: number;
  comments: number;
  reshares: number;
  saves: number;
  newFollowers: number;
}
export type MetricKey = keyof Totals;
export interface DayPoint extends Totals {
  day: string;
}

const METRICS: MetricKey[] = ["views", "opens", "likes", "comments", "reshares", "saves", "newFollowers"];
const zero = (): Totals => ({ views: 0, opens: 0, likes: 0, comments: 0, reshares: 0, saves: 0, newFollowers: 0 });
const points = (t: Totals): number => t.likes + 3 * t.comments + 4 * t.reshares + 5 * t.saves;

function sumPoints(series: DayPoint[]): Totals {
  const total = zero();
  for (const point of series) for (const key of METRICS) total[key] += point[key];
  return total;
}

interface Period {
  days: string[];
  since: Date;
  until: Date;
}

/** The last `days` calendar days in Nairobi time, shifted back by offsetDays (0 = ending today). */
async function periodFor(days: number, offsetDays: number): Promise<Period> {
  const result = await query<{ day: string; start_at: Date; end_at: Date }>(
    `WITH base AS (SELECT date_trunc('day', now() AT TIME ZONE $1::text) AS today)
     SELECT to_char(g, 'YYYY-MM-DD') AS day,
            (g AT TIME ZONE $1::text) AS start_at,
            ((g + interval '1 day') AT TIME ZONE $1::text) AS end_at
       FROM base,
            generate_series(base.today - make_interval(days => $2::int + $3::int - 1), base.today - make_interval(days => $3::int), interval '1 day') AS g
      ORDER BY g`,
    [INSIGHTS_TZ, days, offsetDays],
  );
  const first = result.rows[0];
  const last = result.rows[result.rows.length - 1];
  if (!first || !last) throw new HttpError(500, "Could not work out the period.", "internal");
  return { days: result.rows.map((r) => r.day), since: first.start_at, until: last.end_at };
}

/* ------------------------------------------------------------------ */
/* Day-by-day series                                                    */
/* ------------------------------------------------------------------ */

async function dailyPoints(ownerId: string, period: Period, markId?: string): Promise<DayPoint[]> {
  const params: unknown[] = [ownerId, period.since.toISOString(), period.until.toISOString(), INSIGHTS_TZ];
  let markFilter = "";
  if (markId) {
    params.push(markId);
    markFilter = "AND m.id = $5::uuid";
  }
  const dayOf = (column: string): string => `to_char((${column} AT TIME ZONE $4::text)::date, 'YYYY-MM-DD')`;
  const counts = async (sql: string, sqlParams: unknown[]): Promise<Map<string, number>> => {
    const result = await query<{ day: string; n: number }>(sql, sqlParams);
    return new Map(result.rows.map((row) => [row.day, row.n]));
  };

  const [feed, likes, comments, reshares, saves, followers] = await Promise.all([
    query<{ day: string; views: number; opens: number }>(
      `SELECT ${dayOf("h.hour")} AS day, sum(h.impressions)::int AS views, sum(h.opens)::int AS opens
         FROM mark_feed_hourly h JOIN marks m ON m.id = h.mark_id
        WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL ${markFilter}
          AND h.hour >= $2::timestamptz AND h.hour < $3::timestamptz GROUP BY 1`,
      params,
    ),
    counts(
      `SELECT ${dayOf("l.created_at")} AS day, count(*)::int AS n
         FROM mark_likes l JOIN marks m ON m.id = l.mark_id
        WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL ${markFilter} AND l.user_id <> $1::uuid
          AND l.created_at >= $2::timestamptz AND l.created_at < $3::timestamptz GROUP BY 1`,
      params,
    ),
    counts(
      `SELECT ${dayOf("c.created_at")} AS day, count(*)::int AS n
         FROM mark_comments c JOIN marks m ON m.id = c.mark_id
        WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL ${markFilter} AND c.author_id <> $1::uuid AND c.deleted_at IS NULL
          AND c.created_at >= $2::timestamptz AND c.created_at < $3::timestamptz GROUP BY 1`,
      params,
    ),
    counts(
      `SELECT ${dayOf("r.created_at")} AS day, count(*)::int AS n
         FROM mark_reshares r JOIN marks m ON m.id = r.mark_id
        WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL ${markFilter} AND r.user_id <> $1::uuid
          AND r.created_at >= $2::timestamptz AND r.created_at < $3::timestamptz GROUP BY 1`,
      params,
    ),
    counts(
      `SELECT ${dayOf("cm.added_at")} AS day, count(*)::int AS n
         FROM collection_marks cm JOIN collections c ON c.id = cm.collection_id JOIN marks m ON m.id = cm.mark_id
        WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL ${markFilter} AND c.owner_id <> $1::uuid
          AND cm.added_at >= $2::timestamptz AND cm.added_at < $3::timestamptz GROUP BY 1`,
      params,
    ),
    markId
      ? Promise.resolve(new Map<string, number>())
      : counts(
          `SELECT ${dayOf("f.created_at")} AS day, count(*)::int AS n
             FROM follows f
            WHERE f.followee_id = $1::uuid AND f.status = 'accepted'
              AND f.created_at >= $2::timestamptz AND f.created_at < $3::timestamptz GROUP BY 1`,
          params.slice(0, 4),
        ),
  ]);

  const feedByDay = new Map(feed.rows.map((row) => [row.day, row]));
  return period.days.map((day) => ({
    day,
    views: feedByDay.get(day)?.views ?? 0,
    opens: feedByDay.get(day)?.opens ?? 0,
    likes: likes.get(day) ?? 0,
    comments: comments.get(day) ?? 0,
    reshares: reshares.get(day) ?? 0,
    saves: saves.get(day) ?? 0,
    newFollowers: followers.get(day) ?? 0,
  }));
}

/* ------------------------------------------------------------------ */
/* Per-mark totals (top marks, categories)                              */
/* ------------------------------------------------------------------ */

async function perMarkTotals(ownerId: string, period: Period): Promise<Map<string, Totals>> {
  const params = [ownerId, period.since.toISOString(), period.until.toISOString()];
  const [feed, likes, comments, reshares, saves] = await Promise.all([
    query<{ mark_id: string; views: number; opens: number }>(
      `SELECT h.mark_id, sum(h.impressions)::int AS views, sum(h.opens)::int AS opens
         FROM mark_feed_hourly h JOIN marks m ON m.id = h.mark_id
        WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL AND h.hour >= $2::timestamptz AND h.hour < $3::timestamptz GROUP BY h.mark_id`,
      params,
    ),
    query<{ mark_id: string; n: number }>(
      `SELECT l.mark_id, count(*)::int AS n FROM mark_likes l JOIN marks m ON m.id = l.mark_id
        WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL AND l.user_id <> $1::uuid AND l.created_at >= $2::timestamptz AND l.created_at < $3::timestamptz GROUP BY l.mark_id`,
      params,
    ),
    query<{ mark_id: string; n: number }>(
      `SELECT c.mark_id, count(*)::int AS n FROM mark_comments c JOIN marks m ON m.id = c.mark_id
        WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL AND c.author_id <> $1::uuid AND c.deleted_at IS NULL AND c.created_at >= $2::timestamptz AND c.created_at < $3::timestamptz GROUP BY c.mark_id`,
      params,
    ),
    query<{ mark_id: string; n: number }>(
      `SELECT r.mark_id, count(*)::int AS n FROM mark_reshares r JOIN marks m ON m.id = r.mark_id
        WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL AND r.user_id <> $1::uuid AND r.created_at >= $2::timestamptz AND r.created_at < $3::timestamptz GROUP BY r.mark_id`,
      params,
    ),
    query<{ mark_id: string; n: number }>(
      `SELECT cm.mark_id, count(*)::int AS n FROM collection_marks cm JOIN collections c ON c.id = cm.collection_id JOIN marks m ON m.id = cm.mark_id
        WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL AND c.owner_id <> $1::uuid AND cm.added_at >= $2::timestamptz AND cm.added_at < $3::timestamptz GROUP BY cm.mark_id`,
      params,
    ),
  ]);

  const map = new Map<string, Totals>();
  const entry = (id: string): Totals => {
    let found = map.get(id);
    if (!found) {
      found = zero();
      map.set(id, found);
    }
    return found;
  };
  for (const row of feed.rows) {
    const e = entry(row.mark_id);
    e.views = row.views;
    e.opens = row.opens;
  }
  for (const row of likes.rows) entry(row.mark_id).likes = row.n;
  for (const row of comments.rows) entry(row.mark_id).comments = row.n;
  for (const row of reshares.rows) entry(row.mark_id).reshares = row.n;
  for (const row of saves.rows) entry(row.mark_id).saves = row.n;
  return map;
}

/** Activity by hour of the day (0-23, Nairobi time) over the last 30 days: other people's likes, comments, reshares and saves. */
async function hourlyActivity(ownerId: string): Promise<number[]> {
  const result = await query<{ hour: number; n: number }>(
    `SELECT extract(hour FROM (e.t AT TIME ZONE $2::text))::int AS hour, count(*)::int AS n
       FROM (
         SELECT l.created_at AS t FROM mark_likes l JOIN marks m ON m.id = l.mark_id
          WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL AND l.user_id <> $1::uuid AND l.created_at > now() - interval '30 days'
         UNION ALL
         SELECT c.created_at FROM mark_comments c JOIN marks m ON m.id = c.mark_id
          WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL AND c.author_id <> $1::uuid AND c.deleted_at IS NULL AND c.created_at > now() - interval '30 days'
         UNION ALL
         SELECT r.created_at FROM mark_reshares r JOIN marks m ON m.id = r.mark_id
          WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL AND r.user_id <> $1::uuid AND r.created_at > now() - interval '30 days'
         UNION ALL
         SELECT cm.added_at FROM collection_marks cm JOIN collections c ON c.id = cm.collection_id JOIN marks m ON m.id = cm.mark_id
          WHERE m.owner_id = $1::uuid AND m.deleted_at IS NULL AND c.owner_id <> $1::uuid AND cm.added_at > now() - interval '30 days'
       ) e GROUP BY 1`,
    [ownerId, INSIGHTS_TZ],
  );
  const hours = new Array<number>(24).fill(0);
  for (const row of result.rows) if (row.hour >= 0 && row.hour < 24) hours[row.hour] = row.n;
  return hours;
}

/* ------------------------------------------------------------------ */
/* Builders (exported for the tests)                                    */
/* ------------------------------------------------------------------ */

export interface TopMark {
  id: string;
  title: string;
  category: string;
  visibility: string;
  totals: Totals;
  points: number;
}

export async function buildOverview(ownerId: string, days: number) {
  const current = await periodFor(days, 0);
  const earlier = await periodFor(days, days);
  const [series, earlierSeries, perMark, hourly] = await Promise.all([
    dailyPoints(ownerId, current),
    dailyPoints(ownerId, earlier),
    perMarkTotals(ownerId, current),
    hourlyActivity(ownerId),
  ]);

  const totals = sumPoints(series);
  const earlierTotals = sumPoints(earlierSeries);
  const feedCountersCoverEarlier = days * 2 <= FEED_COUNTER_DAYS;
  const previous: Record<MetricKey, number | null> = {
    ...earlierTotals,
    views: feedCountersCoverEarlier ? earlierTotals.views : null,
    opens: feedCountersCoverEarlier ? earlierTotals.opens : null,
  };

  const ids = [...perMark.keys()];
  const info = new Map<string, { title: string; category: string; visibility: string }>();
  if (ids.length > 0) {
    const rows = await query<{ id: string; title: string; category: string; visibility: string }>(
      "SELECT id, title, category, visibility FROM marks WHERE id = ANY($1::uuid[]) AND owner_id = $2::uuid AND deleted_at IS NULL",
      [ids, ownerId],
    );
    for (const row of rows.rows) info.set(row.id, row);
  }

  const active = ids
    .filter((id) => info.has(id))
    .map((id) => ({ id, totals: perMark.get(id)!, points: points(perMark.get(id)!) }))
    .filter((entry) => entry.points > 0 || entry.totals.views > 0);
  active.sort((a, b) => b.points - a.points || b.totals.views - a.totals.views || a.id.localeCompare(b.id));

  const topMarks: TopMark[] = active.slice(0, 5).map((entry) => ({
    id: entry.id,
    title: info.get(entry.id)!.title,
    category: info.get(entry.id)!.category,
    visibility: info.get(entry.id)!.visibility,
    totals: entry.totals,
    points: entry.points,
  }));

  const byCategory = new Map<string, { marks: number; points: number }>();
  for (const entry of active) {
    const category = info.get(entry.id)!.category;
    const slot = byCategory.get(category) ?? { marks: 0, points: 0 };
    slot.marks += 1;
    slot.points += entry.points;
    byCategory.set(category, slot);
  }
  const categories = [...byCategory.entries()].map(([category, value]) => ({ category, ...value })).sort((a, b) => b.points - a.points);

  return { days, timezone: INSIGHTS_TZ, feedCounterDays: FEED_COUNTER_DAYS, series, totals, previous, topMarks, categories, hourly };
}

interface OwnMark {
  id: string;
  title: string;
  category: string;
  visibility: string;
  hide_exact_location: boolean;
  description: string | null;
  tags: string[];
  place_name: string | null;
  photos: number;
  created_at: Date;
}

function tipsFor(mark: OwnMark, totals: Totals): string[] {
  const tips: string[] = [];
  if (mark.visibility === "private") tips.push("This mark is private, so it is not shown in anyone's feed. Make it public or friends-only if you want others to see it.");
  if (mark.photos === 0) tips.push("Add a photo: marks with photos are more inviting and are shown more.");
  if ((mark.description ?? "").length < 40) tips.push("Write a few sentences about the place and what you did there.");
  if (mark.tags.length === 0) tips.push("Add one or two tags, like hiking or coffee, so people who like those topics can find it.");
  if (!mark.place_name && !mark.hide_exact_location) tips.push("Add the place name so searches for it find your mark.");
  if (totals.views >= 100 && totals.opens / Math.max(1, totals.views) < 0.02) tips.push("People see it but rarely open it. Try a clearer title or a stronger first photo.");
  if (totals.opens >= 20 && totals.likes + totals.comments === 0) tips.push("People open it but do not react. Ending with a question or a tip can invite comments.");
  return tips;
}

/** Insights for one mark of the owner, or null when the mark is not theirs (or is in the trash). */
export async function buildMarkInsights(ownerId: string, markId: string, days: number) {
  const found = await query<OwnMark>(
    `SELECT m.id, m.title, m.category, m.visibility, m.hide_exact_location, m.description, m.tags, m.place_name, m.created_at,
            (SELECT count(*)::int FROM mark_media mm WHERE mm.mark_id = m.id) AS photos
       FROM marks m WHERE m.id = $1::uuid AND m.owner_id = $2::uuid AND m.deleted_at IS NULL`,
    [markId, ownerId],
  );
  const mark = found.rows[0];
  if (!mark) return null;
  const period = await periodFor(days, 0);
  const series = await dailyPoints(ownerId, period, markId);
  const totals = sumPoints(series);
  return {
    mark: { id: mark.id, title: mark.title, category: mark.category, visibility: mark.visibility, createdAt: mark.created_at },
    days,
    series,
    totals,
    tips: tipsFor(mark, totals),
  };
}

/* ------------------------------------------------------------------ */
/* Routes                                                               */
/* ------------------------------------------------------------------ */

insightsRouter.get(
  "/overview",
  requireAuth,
  validate(periodQuery, "query"),
  asyncHandler(async (req, res) => {
    const { days } = getQuery<z.infer<typeof periodQuery>>(req);
    res.json(await buildOverview(req.auth!.userId, days));
  }),
);

insightsRouter.get(
  "/marks/:markId",
  requireAuth,
  validate(markParams, "params"),
  validate(periodQuery, "query"),
  asyncHandler(async (req, res) => {
    const { markId } = getParams<z.infer<typeof markParams>>(req);
    const { days } = getQuery<z.infer<typeof periodQuery>>(req);
    const result = await buildMarkInsights(req.auth!.userId, markId, days);
    if (!result) throw new HttpError(404, "Mark not found.", "not_found");
    res.json(result);
  }),
);

// File: server/src/modules/insights/insights.ts
// End of file