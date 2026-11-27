/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/mark-view.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The single shared "recipe" for turning marks from the database into the JSON the website and mobile app receive.
 *   Marks appear in many places (own list, map, nearby, search, feed, profiles, recommendations, share links), and every one
 *   of them must return exactly the same shape and apply the same privacy rules. This file guarantees that.
 *
 * DETAILED EXPLANATION:
 *   CONSTANTS: MARK_CATEGORIES, TRANSPORT_MODES, VISIBILITIES - the allowed values, shared by validation and by the /marks/meta endpoint.
 *   markSelectSql(viewerParam): the SELECT ... FROM marks m JOIN users o part of every marks query. It returns the coordinates as
 *   plain lat/lng numbers, the owner's public details, the like state for the viewer (liked_by_me), and a "cursor_t" text column
 *   for pagination. The caller adds WHERE / ORDER BY / LIMIT.
 *   loadMedia(ids): fetches the photos for many marks in ONE query (no per-mark queries).
 *   serializeMark(row, viewerId, media): builds the public JSON and applies PRIVACY:
 *     - If the viewer is NOT the owner and the mark has "hide exact location": coordinates are replaced by stableFuzz() (a fixed
 *       150-400 m shift), `location.approximate` is true, and accuracy and place name are removed.
 *     - The footstep trail is only "available" to the owner, or to others when the owner turned on share_trail AND did not hide
 *       the exact location. The trail's geometry itself is served by a separate endpoint (GET /marks/:id/trail).
 *     - Email and other private owner fields are never included.
 *   serializeMarks(rows, viewerId): the batch version used by every list endpoint.
 *
 * USED BY: marks, social (feed), recommendations, users (profiles), hunts modules.
 *
 * AI NOTE: Add new public mark fields HERE (and to MarkRow + markSelectSql) so every endpoint gets them. Never return a raw row.
 */
import { query } from "../db/database";
import { roundCoord, stableFuzz } from "./geo";

export const MARK_CATEGORIES = ["nature", "adventure", "food", "city", "culture", "event", "general"] as const;
export const TRANSPORT_MODES = [
  "walking",
  "running",
  "cycling",
  "motorbike",
  "car",
  "matatu",
  "bus",
  "train",
  "boat",
  "flight",
  "other",
] as const;
export const VISIBILITIES = ["private", "friends", "public"] as const;

export type MarkCategory = (typeof MARK_CATEGORIES)[number];
export type TransportMode = (typeof TRANSPORT_MODES)[number];
export type Visibility = (typeof VISIBILITIES)[number];

export interface MarkRow {
  id: string;
  owner_id: string;
  owner_username: string;
  owner_display_name: string;
  owner_avatar_url: string | null;
  title: string;
  description: string | null;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  place_name: string | null;
  category: string;
  transport_mode: string | null;
  visibility: string;
  hide_exact_location: boolean;
  visited_at: Date;
  like_count: number;
  comment_count: number;
  reshare_count: number;
  tags: string[];
  share_trail: boolean;
  trail_distance_m: number | null;
  trail_duration_s: number | null;
  has_trail: boolean;
  created_at: Date;
  updated_at: Date;
  cursor_t: string;
  liked_by_me: boolean;
}

export interface MediaItem {
  id: string;
  url: string;
  kind: string;
  width: number | null;
  height: number | null;
  caption: string | null;
  sortOrder: number;
}

/** The SELECT ... FROM part shared by every marks query. Aliases: m = marks, o = owner (users). */
export function markSelectSql(viewerParam: string): string {
  return `SELECT m.id, m.owner_id, o.username AS owner_username, o.display_name AS owner_display_name, o.avatar_url AS owner_avatar_url,
    m.title, m.description, ST_Y(m.location::geometry) AS lat, ST_X(m.location::geometry) AS lng, m.accuracy_m, m.place_name,
    m.category, m.transport_mode, m.visibility, m.hide_exact_location, m.visited_at,
    m.like_count, m.comment_count, m.reshare_count, m.tags, m.share_trail, m.trail_distance_m, m.trail_duration_s,
    (m.trail IS NOT NULL) AS has_trail, m.created_at, m.updated_at, m.created_at::text AS cursor_t,
    EXISTS (SELECT 1 FROM mark_likes l WHERE l.mark_id = m.id AND l.user_id = ${viewerParam}::uuid) AS liked_by_me
  FROM marks m JOIN users o ON o.id = m.owner_id`;
}

export async function loadMedia(markIds: string[]): Promise<Map<string, MediaItem[]>> {
  const map = new Map<string, MediaItem[]>();
  if (markIds.length === 0) return map;

  const result = await query<{
    mark_id: string;
    id: string;
    url: string;
    kind: string;
    width: number | null;
    height: number | null;
    caption: string | null;
    sort_order: number;
  }>(
    `SELECT mark_id, id, url, kind, width, height, caption, sort_order
       FROM mark_media WHERE mark_id = ANY($1::uuid[]) ORDER BY sort_order, created_at`,
    [markIds],
  );

  for (const row of result.rows) {
    const list = map.get(row.mark_id) ?? [];
    list.push({
      id: row.id,
      url: row.url,
      kind: row.kind,
      width: row.width,
      height: row.height,
      caption: row.caption,
      sortOrder: row.sort_order,
    });
    map.set(row.mark_id, list);
  }
  return map;
}

export function serializeMark(row: MarkRow, viewerId: string | null, media: MediaItem[] = []) {
  const isMine = viewerId !== null && viewerId === row.owner_id;
  const approximate = !isMine && row.hide_exact_location;
  const point = approximate ? stableFuzz(row.lat, row.lng, row.id) : { lat: row.lat, lng: row.lng };
  const trailAvailable = row.has_trail && (isMine || (row.share_trail && !row.hide_exact_location));

  return {
    id: row.id,
    owner: {
      id: row.owner_id,
      username: row.owner_username,
      displayName: row.owner_display_name,
      avatarUrl: row.owner_avatar_url,
    },
    title: row.title,
    description: row.description,
    location: { lat: roundCoord(point.lat), lng: roundCoord(point.lng), approximate },
    accuracyM: approximate ? null : row.accuracy_m,
    placeName: approximate ? null : row.place_name,
    category: row.category,
    transportMode: row.transport_mode,
    visibility: row.visibility,
    hideExactLocation: row.hide_exact_location,
    visitedAt: row.visited_at,
    tags: row.tags,
    stats: { likes: row.like_count, comments: row.comment_count, reshares: row.reshare_count },
    trail: {
      available: trailAvailable,
      shared: row.share_trail,
      distanceM: trailAvailable ? row.trail_distance_m : null,
      durationS: trailAvailable ? row.trail_duration_s : null,
    },
    media,
    likedByMe: row.liked_by_me,
    isMine,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export type PublicMark = ReturnType<typeof serializeMark>;

/** Batch version used by every list endpoint: one extra query loads the photos of all marks. */
export async function serializeMarks(rows: MarkRow[], viewerId: string | null): Promise<PublicMark[]> {
  const media = await loadMedia(rows.map((r) => r.id));
  return rows.map((row) => serializeMark(row, viewerId, media.get(row.id) ?? []));
}

// File: server/src/lib/mark-view.ts
// End of file