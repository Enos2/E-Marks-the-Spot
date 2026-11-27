/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/visibility.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The ONE place that decides who is allowed to see a mark. Every query that returns marks (lists, search, map, feed,
 *   recommendations, comments, likes) uses these helpers, so a private mark can never leak through some forgotten endpoint.
 *
 * DETAILED EXPLANATION:
 *   RULES enforced (in SQL, inside the same query that fetches the data):
 *     1. Deleted marks, marks hidden or removed by moderators, and marks of banned/suspended/deleted users are invisible.
 *     2. The OWNER always sees their own marks.
 *     3. If either person has BLOCKED the other, the mark is invisible to the viewer.
 *     4. Otherwise: "public" marks are visible to everyone (signed in or not); "friends" marks only to friends;
 *        "private" marks to nobody else. A FRIEND means a mutual accepted follow (each follows the other).
 *   canViewMarkSql(viewerParam) returns a SQL condition. Use it with the aliases m (marks) and o (users, the owner):
 *        SELECT ... FROM marks m JOIN users o ON o.id = m.owner_id WHERE ${canViewMarkSql("$1")} ...
 *   where $1 is the viewer's user id (or NULL for an anonymous visitor).
 *   locationSearchableSql() is for map and "nearby" searches: marks whose owner chose "hide exact location" are EXCLUDED from
 *   other people's searches. Otherwise an attacker could find the real spot by asking "is there a mark within 50 m of here?"
 *   at many places (this trick works even when the displayed position is fuzzed).
 *   assertCanViewMark() fetches a mark's basics or throws 404 (never 403: a 403 would confirm a private mark exists).
 *   areFriends / isBlockedEitherWay / assertCanInteract are small helpers for people-to-people actions.
 *
 * USED BY: marks, social, recommendations, hunts, admin (with its own override) modules.
 *
 * AI NOTE: Never write a marks query without canViewMarkSql. Return 404, not 403, for things the viewer may not see.
 */
import { query } from "../db/database";
import { HttpError } from "../middleware/security-middleware";

export function canViewMarkSql(viewerParam: string, markAlias = "m", ownerAlias = "o"): string {
  const v = `${viewerParam}::uuid`;
  return `(
    ${markAlias}.deleted_at IS NULL AND ${markAlias}.moderation_status = 'ok' AND ${ownerAlias}.status = 'active'
    AND (
      ${markAlias}.owner_id = ${v}
      OR (
        NOT EXISTS (
          SELECT 1 FROM blocks b
           WHERE (b.blocker_id = ${v} AND b.blocked_id = ${markAlias}.owner_id)
              OR (b.blocker_id = ${markAlias}.owner_id AND b.blocked_id = ${v})
        )
        AND (
          ${markAlias}.visibility = 'public'
          OR (
            ${markAlias}.visibility = 'friends'
            AND EXISTS (
              SELECT 1 FROM follows f1
                JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
               WHERE f1.follower_id = ${v} AND f1.followee_id = ${markAlias}.owner_id
                 AND f1.status = 'accepted' AND f2.status = 'accepted'
            )
          )
        )
      )
    )
  )`;
}

/** Marks with "hide exact location" may only be found by their owner in map/nearby searches. */
export function locationSearchableSql(viewerParam: string, markAlias = "m"): string {
  return `(${markAlias}.hide_exact_location = FALSE OR ${markAlias}.owner_id = ${viewerParam}::uuid)`;
}

export interface MarkBasics {
  id: string;
  owner_id: string;
  visibility: string;
  title: string;
}

/** Returns the mark's basics if the viewer may see it; otherwise throws 404. */
export async function assertCanViewMark(markId: string, viewerId: string | null): Promise<MarkBasics> {
  const result = await query<MarkBasics>(
    `SELECT m.id, m.owner_id, m.visibility, m.title
       FROM marks m JOIN users o ON o.id = m.owner_id
      WHERE m.id = $2 AND ${canViewMarkSql("$1")}`,
    [viewerId, markId],
  );
  const row = result.rows[0];
  if (!row) throw new HttpError(404, "Mark not found.", "not_found");
  return row;
}

export async function areFriends(userA: string, userB: string): Promise<boolean> {
  const result = await query(
    `SELECT 1 FROM follows f1
       JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
      WHERE f1.follower_id = $1 AND f1.followee_id = $2 AND f1.status = 'accepted' AND f2.status = 'accepted'`,
    [userA, userB],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function isBlockedEitherWay(userA: string, userB: string): Promise<boolean> {
  const result = await query(
    `SELECT 1 FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)`,
    [userA, userB],
  );
  return (result.rowCount ?? 0) > 0;
}

/** Throws 404 when one user has blocked the other (used before follows, comments, invites, messages). */
export async function assertCanInteract(actorId: string, targetId: string): Promise<void> {
  if (actorId !== targetId && (await isBlockedEitherWay(actorId, targetId))) {
    throw new HttpError(404, "User not found.", "not_found");
  }
}

// File: server/src/lib/visibility.ts
// End of file