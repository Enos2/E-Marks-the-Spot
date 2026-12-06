/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/suggest/suggest.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Search typeahead: as the member types, suggests tags, place names and mark titles that exist, and offers "Did you mean ...?" when nothing matches. Mounted at /api/v1/suggest.
 *
 * DETAILED EXPLANATION:
 *   GET /?q=...   (works for visitors too; q is 1 to 40 characters)  ->  {suggestions: [{type, text}], didYouMean}
 *     - TAGS that START with what was typed (a leading # is ignored), PLACE NAMES and TITLES that CONTAIN it. At most 8 suggestions: starts-with matches first, then the most used.
 *     - Only text from marks THE VIEWER MAY SEE is used (the normal visibility rule), so a private mark's title or tags are never suggested to anyone else.
 *     - PRIVACY: the place name of a hidden-location mark is suggested to its OWNER only (otherwise typing letters would reveal where a hidden mark is).
 *     - didYouMean: only when there are no suggestions and at least 3 letters were typed. It looks for the most similar PUBLIC tag or non-hidden place name using trigram similarity
 *       (needs the pg_trgm extension from migration 008; without it the field is simply null).
 *   The app waits 250 ms after typing stops before asking, so this is not called on every keystroke.
 *
 * CONNECTS TO: lib/visibility.ts (canViewMarkSql), web/src/components/SearchBox.tsx.
 *
 * AI NOTE: Keep canViewMarkSql in every query, and keep the hidden-location place name rule. Escape LIKE wildcards in what the member typed.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import { asyncHandler, optionalAuth, validate } from "../../middleware/security-middleware";
import { canViewMarkSql } from "../../lib/visibility";

export const suggestRouter = Router();

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const suggestQuery = z.object({ q: z.string().trim().min(1).max(40) });

export interface Suggestion {
  type: "tag" | "place" | "title";
  text: string;
}

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, "\\$&");

interface Row {
  text: string;
  n: number;
}

/** Exported for the tests. */
export async function suggestFor(viewerId: string | null, rawQuery: string): Promise<{ suggestions: Suggestion[]; didYouMean: string | null }> {
  const q = rawQuery.trim().toLowerCase().replace(/^#/, "").slice(0, 40);
  if (q.length < 1) return { suggestions: [], didYouMean: null };
  const prefix = `${escapeLike(q)}%`;
  const contains = `%${escapeLike(q)}%`;

  const [tags, places, titles] = await Promise.all([
    query<Row>(
      `SELECT t.tag AS text, count(*)::int AS n
         FROM (SELECT unnest(m.tags) AS tag FROM marks m JOIN users o ON o.id = m.owner_id
                WHERE ${canViewMarkSql("$1")} ORDER BY m.created_at DESC LIMIT 20000) t
        WHERE t.tag LIKE $2 GROUP BY t.tag ORDER BY n DESC, t.tag LIMIT 5`,
      [viewerId, prefix],
    ),
    query<Row>(
      `SELECT m.place_name AS text, count(*)::int AS n
         FROM marks m JOIN users o ON o.id = m.owner_id
        WHERE ${canViewMarkSql("$1")} AND m.place_name ILIKE $2 AND (m.hide_exact_location = FALSE OR m.owner_id = $1::uuid)
        GROUP BY m.place_name ORDER BY n DESC, m.place_name LIMIT 5`,
      [viewerId, contains],
    ),
    query<Row>(
      `SELECT min(m.title) AS text, count(*)::int AS n
         FROM marks m JOIN users o ON o.id = m.owner_id
        WHERE ${canViewMarkSql("$1")} AND m.title ILIKE $2
        GROUP BY lower(m.title) ORDER BY n DESC, min(m.title) LIMIT 5`,
      [viewerId, contains],
    ),
  ]);

  const items: Array<Suggestion & { n: number; starts: boolean }> = [
    ...tags.rows.map((r) => ({ type: "tag" as const, text: r.text, n: r.n, starts: r.text.toLowerCase().startsWith(q) })),
    ...places.rows.map((r) => ({ type: "place" as const, text: r.text, n: r.n, starts: r.text.toLowerCase().startsWith(q) })),
    ...titles.rows.map((r) => ({ type: "title" as const, text: r.text, n: r.n, starts: r.text.toLowerCase().startsWith(q) })),
  ];
  items.sort((a, b) => Number(b.starts) - Number(a.starts) || b.n - a.n || a.text.localeCompare(b.text));

  const seen = new Set<string>();
  const suggestions: Suggestion[] = [];
  for (const item of items) {
    const key = item.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    suggestions.push({ type: item.type, text: item.text });
    if (suggestions.length >= 8) break;
  }

  let didYouMean: string | null = null;
  if (suggestions.length === 0 && q.length >= 3) {
    try {
      const similar = await query<{ word: string; sim: number }>(
        `WITH visible AS (
           SELECT m.tags, m.place_name, m.hide_exact_location FROM marks m JOIN users o ON o.id = m.owner_id
            WHERE ${canViewMarkSql("$1")} AND m.visibility = 'public' ORDER BY m.created_at DESC LIMIT 5000
         ),
         words AS (
           SELECT DISTINCT unnest(tags) AS word FROM visible
           UNION
           SELECT DISTINCT place_name FROM visible WHERE place_name IS NOT NULL AND hide_exact_location = FALSE
         )
         SELECT word, similarity(lower(word), $2::text) AS sim FROM words
          WHERE similarity(lower(word), $2::text) > 0.35 ORDER BY sim DESC, word LIMIT 1`,
        [viewerId, q],
      );
      didYouMean = similar.rows[0]?.word ?? null;
    } catch {
      didYouMean = null; // pg_trgm is not available: no spelling help, everything else still works
    }
  }
  return { suggestions, didYouMean };
}

suggestRouter.get(
  "/",
  optionalAuth,
  validate(suggestQuery, "query"),
  asyncHandler(async (req, res) => {
    const { q } = getQuery<z.infer<typeof suggestQuery>>(req);
    res.json(await suggestFor(req.auth?.userId ?? null, q));
  }),
);

// File: server/src/modules/suggest/suggest.ts
// End of file