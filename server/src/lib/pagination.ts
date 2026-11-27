/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/pagination.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   One consistent way for every list endpoint (marks, comments, notifications, feed, hunts, admin tables) to return
 *   "pages" of results using cursors, so lists stay fast and correct even with millions of rows.
 *
 * DETAILED EXPLANATION:
 *   WHY CURSORS, NOT PAGE NUMBERS: with "page 3" style paging, new rows arriving while someone scrolls cause duplicates or
 *   skipped items, and large offsets are slow. A cursor remembers the LAST row seen (its time and id); the next request asks for
 *   "rows older than that", which is stable and uses the index.
 *   HOW TO USE (every list query follows this recipe):
 *     1. Validate the query string with pageQuerySchema -> { limit, cursor? }.
 *     2. decodeCursor(cursor) -> { t, id } | null.
 *     3. Add applyCursor(cursor, params, "m.created_at", "m.id") to the WHERE clause (it appends the needed parameters).
 *     4. ORDER BY created_at DESC, id DESC and fetch LIMIT limit + 1 rows. Select the time as "<column>::text AS cursor_t"
 *        so no microsecond precision is lost (JavaScript dates only keep milliseconds).
 *     5. buildPage(rows, limit) -> { items, nextCursor }. nextCursor is null on the last page.
 *   The cursor is opaque to clients (base64url JSON). decodeCursor() strictly validates it, so a tampered cursor gives a 400
 *   error and can never inject SQL (the values are also passed as parameters).
 *
 * USED BY: every module that returns lists.
 *
 * AI NOTE: Always include the id as a tie-breaker in ORDER BY; times alone are not unique.
 */
import { z } from "zod";
import { HttpError } from "../middleware/security-middleware";
import { isUuid } from "../security/security-core";

export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(300).optional(),
});

export interface Cursor {
  t: string;
  id: string;
}

const CURSOR_TIME_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

/** Returns null when no cursor was sent; throws 400 for a malformed one. */
export function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as { t?: unknown; id?: unknown };
    if (typeof value.t === "string" && CURSOR_TIME_RE.test(value.t) && isUuid(value.id)) {
      return { t: value.t, id: value.id };
    }
  } catch {
    // fall through to the error below
  }
  throw new HttpError(400, "Invalid page cursor.", "bad_cursor");
}

/**
 * Returns the SQL condition for "older than the cursor" and appends its two parameters to `params`.
 * Returns an empty string when there is no cursor. Place it inside a WHERE clause that already has a condition.
 */
export function applyCursor(cursor: Cursor | null, params: unknown[], timeColumn = "m.created_at", idColumn = "m.id"): string {
  if (!cursor) return "";
  params.push(cursor.t, cursor.id);
  const timeParam = params.length - 1;
  const idParam = params.length;
  return `AND (${timeColumn}, ${idColumn}) < ($${timeParam}::timestamptz, $${idParam}::uuid)`;
}

/** Turns `limit + 1` fetched rows into one page plus the cursor for the next page. */
export function buildPage<T extends { id: string; cursor_t: string }>(
  rows: T[],
  limit: number,
): { items: T[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return { items, nextCursor: hasMore && last ? encodeCursor({ t: last.cursor_t, id: last.id }) : null };
}

// File: server/src/lib/pagination.ts
// End of file