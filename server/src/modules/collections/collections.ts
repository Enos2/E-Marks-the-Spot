/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/collections/collections.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Collections: named lists of marks that a member can keep private, share with friends or make public. Mounted at /api/v1/collections.
 *
 * DETAILED EXPLANATION:
 *   ROUTES (all JSON; * = signed-in required, the others work for visitors too when the collection is public)
 *     GET    /mine *                    my collections, newest first, 20 per page. Optional ?markId=<id> adds "containsMark" to each (for the "Save to collection" window).
 *     GET    /by-user/:userId           another member's collections that the viewer may see (used on profiles).
 *     POST   /by-mark/:markId *         body {add: [collectionId...], remove: [collectionId...]}: put one mark in or out of several of MY collections in one request.
 *     POST   /  *                       create {title, description?, visibility?}. Up to 50 collections per member.
 *     GET    /:id                       one collection (404 if the viewer may not see it).
 *     PATCH  /:id *                     owner: change title, description (null clears it) or visibility.
 *     DELETE /:id *                     owner: delete the collection (the marks themselves are NOT deleted).
 *     GET    /:id/marks                 the marks inside, newest first, 12-50 per page, each one checked against the normal mark privacy rules.
 *     POST   /:id/marks *               owner: add one mark {markId}. The owner must be allowed to SEE that mark (own marks, or others' visible marks). Up to 500 marks per collection.
 *     DELETE /:id/marks/:markId *       owner: remove a mark from the collection.
 *   PRIVACY RULES (enforced in SQL together with the data, never afterwards)
 *     - A collection is visible to its owner always; to others only if the owner is active, nobody has blocked the other, and the visibility is public, or friends with a mutual follow.
 *     - Adding a mark to a collection NEVER changes who can see the mark. Listing the marks of a collection filters every mark with canViewMarkSql(), so private marks of
 *       other people vanish for the viewer even inside a public collection. The "markCount" and the cover photos shown on cards use the same filter (so a card never leaks that a hidden mark exists).
 *     - Things the viewer may not see answer 404, never 403.
 *   LIMITS: title 1-80 characters, description up to 500, 50 collections per member, 500 marks per collection, writes limited by writeLimiter.
 *
 * CONNECTS TO: lib/visibility.ts (canViewMarkSql, assertCanViewMark), lib/mark-view.ts (markSelectSql, serializeMarks), lib/pagination.ts, security-core.ts (sanitizeUserText).
 *
 * KNOWN GAPS (future work): collections are not yet included in the "download my data" export (users module), and cannot yet be reported by members (the reports module
 *   only knows user, mark, comment, media). Deleting an account removes its collections automatically (ON DELETE CASCADE).
 *
 * AI NOTE: Declare static routes (/mine, /by-user/..., /by-mark/...) BEFORE the /:id routes. Never skip canViewMarkSql when selecting marks.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query, withTransaction } from "../../db/database";
import { HttpError, asyncHandler, optionalAuth, requireAuth, validate, writeLimiter } from "../../middleware/security-middleware";
import { sanitizeUserText } from "../../security/security-core";
import { applyCursor, buildPage, decodeCursor, pageQuerySchema } from "../../lib/pagination";
import { assertCanViewMark, canViewMarkSql } from "../../lib/visibility";
import { markSelectSql, serializeMarks, type MarkRow } from "../../lib/mark-view";

export const collectionsRouter = Router();

const MAX_COLLECTIONS = 50;
const MAX_MARKS_PER_COLLECTION = 500;

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;
const getBody = <T>(req: Request): T => req.body as unknown as T;

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const visibilityEnum = z.enum(["private", "friends", "public"]);
const idParams = z.object({ id: z.string().uuid() });
const collectionMarkParams = z.object({ id: z.string().uuid(), markId: z.string().uuid() });
const markParams = z.object({ markId: z.string().uuid() });
const userParams = z.object({ userId: z.string().uuid() });
const mineQuery = pageQuerySchema.extend({ markId: z.string().uuid().optional() });

const createSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    description: z.string().trim().max(500).optional(),
    visibility: visibilityEnum.default("private"),
  })
  .strict();

const updateSchema = z
  .object({
    title: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    visibility: visibilityEnum.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change.");

const addMarkSchema = z.object({ markId: z.string().uuid() }).strict();
const setForMarkSchema = z
  .object({
    add: z.array(z.string().uuid()).max(50).default([]),
    remove: z.array(z.string().uuid()).max(50).default([]),
  })
  .strict();

/* ------------------------------------------------------------------ */
/* Shared SQL and helpers                                               */
/* ------------------------------------------------------------------ */

interface CollectionRow {
  id: string;
  owner_id: string;
  owner_username: string;
  owner_display_name: string;
  owner_avatar_url: string | null;
  title: string;
  description: string | null;
  visibility: string;
  created_at: Date;
  updated_at: Date;
  cursor_t: string;
  mark_count: number;
  covers: string[] | null;
  contains_mark: boolean;
}

/** Who may see a collection (aliases: c = collections, co = its owner). Same shape as canViewMarkSql. */
function canViewCollectionSql(viewerParam: string, c = "c", o = "co"): string {
  const v = `${viewerParam}::uuid`;
  return `(
    ${o}.status = 'active'
    AND (
      ${c}.owner_id = ${v}
      OR (
        NOT EXISTS (
          SELECT 1 FROM blocks b
           WHERE (b.blocker_id = ${v} AND b.blocked_id = ${c}.owner_id)
              OR (b.blocker_id = ${c}.owner_id AND b.blocked_id = ${v})
        )
        AND (
          ${c}.visibility = 'public'
          OR (
            ${c}.visibility = 'friends'
            AND EXISTS (
              SELECT 1 FROM follows f1
                JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
               WHERE f1.follower_id = ${v} AND f1.followee_id = ${c}.owner_id
                 AND f1.status = 'accepted' AND f2.status = 'accepted'
            )
          )
        )
      )
    )
  )`;
}

/**
 * The SELECT ... FROM part for collections. The mark count and the cover photos only count marks the VIEWER may see.
 * markParam (like "$3") adds contains_mark: whether that mark is in the collection.
 */
function collectionSelectSql(viewerParam: string, markParam: string | null): string {
  return `SELECT c.id, c.owner_id, co.username AS owner_username, co.display_name AS owner_display_name, co.avatar_url AS owner_avatar_url,
    c.title, c.description, c.visibility, c.created_at, c.updated_at, c.created_at::text AS cursor_t,
    (SELECT count(*)::int FROM collection_marks cm JOIN marks m ON m.id = cm.mark_id JOIN users o ON o.id = m.owner_id
      WHERE cm.collection_id = c.id AND ${canViewMarkSql(viewerParam)}) AS mark_count,
    ARRAY(
      SELECT x.url FROM (
        SELECT (SELECT mm.url FROM mark_media mm WHERE mm.mark_id = m.id ORDER BY mm.sort_order, mm.created_at LIMIT 1) AS url
          FROM collection_marks cm JOIN marks m ON m.id = cm.mark_id JOIN users o ON o.id = m.owner_id
         WHERE cm.collection_id = c.id AND ${canViewMarkSql(viewerParam)}
         ORDER BY cm.added_at DESC LIMIT 8
      ) x WHERE x.url IS NOT NULL LIMIT 3
    ) AS covers,
    ${
      markParam
        ? `EXISTS (SELECT 1 FROM collection_marks cx WHERE cx.collection_id = c.id AND cx.mark_id = ${markParam}::uuid)`
        : "FALSE"
    } AS contains_mark
  FROM collections c JOIN users co ON co.id = c.owner_id`;
}

function serializeCollection(row: CollectionRow, viewerId: string | null) {
  return {
    id: row.id,
    owner: { id: row.owner_id, username: row.owner_username, displayName: row.owner_display_name, avatarUrl: row.owner_avatar_url },
    title: row.title,
    description: row.description,
    visibility: row.visibility,
    markCount: row.mark_count,
    covers: row.covers ?? [],
    containsMark: row.contains_mark,
    isMine: viewerId !== null && viewerId === row.owner_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadCollection(id: string, viewerId: string | null): Promise<CollectionRow> {
  const result = await query<CollectionRow>(`${collectionSelectSql("$1", null)} WHERE c.id = $2::uuid AND ${canViewCollectionSql("$1")}`, [viewerId, id]);
  const row = result.rows[0];
  if (!row) throw new HttpError(404, "Collection not found.", "not_found");
  return row;
}

/** Throws 404 unless the collection exists and belongs to the user (404, so other people's collections are never confirmed). */
async function assertOwnsCollection(id: string, userId: string): Promise<void> {
  const result = await query("SELECT 1 FROM collections WHERE id = $1 AND owner_id = $2", [id, userId]);
  if (!result.rowCount) throw new HttpError(404, "Collection not found.", "not_found");
}

async function countCollectionMarks(id: string): Promise<number> {
  const result = await query<{ n: number }>("SELECT count(*)::int AS n FROM collection_marks WHERE collection_id = $1", [id]);
  return result.rows[0]?.n ?? 0;
}

/* ------------------------------------------------------------------ */
/* Lists                                                                */
/* ------------------------------------------------------------------ */

collectionsRouter.get(
  "/mine",
  requireAuth,
  validate(mineQuery, "query"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const qy = getQuery<z.infer<typeof mineQuery>>(req);
    const params: unknown[] = [me];
    let markParam: string | null = null;
    if (qy.markId) {
      params.push(qy.markId);
      markParam = `$${params.length}`;
    }
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "c.created_at", "c.id");
    params.push(qy.limit + 1);
    const result = await query<CollectionRow>(
      `${collectionSelectSql("$1", markParam)} WHERE c.owner_id = $1::uuid ${cursorSql} ORDER BY c.created_at DESC, c.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({ items: page.items.map((row) => serializeCollection(row, me)), nextCursor: page.nextCursor });
  }),
);

collectionsRouter.get(
  "/by-user/:userId",
  optionalAuth,
  validate(userParams, "params"),
  validate(pageQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const { userId } = getParams<z.infer<typeof userParams>>(req);
    const qy = getQuery<z.infer<typeof pageQuerySchema>>(req);
    const params: unknown[] = [viewerId, userId];
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "c.created_at", "c.id");
    params.push(qy.limit + 1);
    const result = await query<CollectionRow>(
      `${collectionSelectSql("$1", null)} WHERE c.owner_id = $2::uuid AND ${canViewCollectionSql("$1")} ${cursorSql}
        ORDER BY c.created_at DESC, c.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({ items: page.items.map((row) => serializeCollection(row, viewerId)), nextCursor: page.nextCursor });
  }),
);

/* ------------------------------------------------------------------ */
/* Put one mark in or out of several collections                        */
/* ------------------------------------------------------------------ */

collectionsRouter.post(
  "/by-mark/:markId",
  requireAuth,
  writeLimiter,
  validate(markParams, "params"),
  validate(setForMarkSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { markId } = getParams<z.infer<typeof markParams>>(req);
    const body = getBody<z.infer<typeof setForMarkSchema>>(req);
    const add = [...new Set(body.add)];
    const remove = [...new Set(body.remove)].filter((id) => !add.includes(id));
    const all = [...add, ...remove];
    if (all.length === 0) {
      res.json({ added: 0, removed: 0 });
      return;
    }

    const owned = await query("SELECT 1 FROM collections WHERE owner_id = $1 AND id = ANY($2::uuid[])", [me, all]);
    if (owned.rowCount !== all.length) throw new HttpError(404, "Collection not found.", "not_found");

    if (add.length > 0) {
      await assertCanViewMark(markId, me);
      const full = await query(
        `SELECT 1 FROM collection_marks WHERE collection_id = ANY($1::uuid[])
          GROUP BY collection_id HAVING count(*) >= $2 AND NOT bool_or(mark_id = $3::uuid)`,
        [add, MAX_MARKS_PER_COLLECTION, markId],
      );
      if (full.rowCount) throw new HttpError(400, `A collection can hold up to ${MAX_MARKS_PER_COLLECTION} marks.`, "limit_reached");
    }

    const result = await withTransaction(async (client) => {
      let added = 0;
      let removed = 0;
      if (add.length > 0) {
        const inserted = await client.query(
          "INSERT INTO collection_marks (collection_id, mark_id) SELECT unnest($1::uuid[]), $2::uuid ON CONFLICT DO NOTHING",
          [add, markId],
        );
        added = inserted.rowCount ?? 0;
      }
      if (remove.length > 0) {
        const deleted = await client.query("DELETE FROM collection_marks WHERE mark_id = $1 AND collection_id = ANY($2::uuid[])", [markId, remove]);
        removed = deleted.rowCount ?? 0;
      }
      if (added + removed > 0) await client.query("UPDATE collections SET updated_at = now() WHERE id = ANY($1::uuid[])", [all]);
      return { added, removed };
    });
    res.json(result);
  }),
);

/* ------------------------------------------------------------------ */
/* Create, read, update, delete                                         */
/* ------------------------------------------------------------------ */

collectionsRouter.post(
  "/",
  requireAuth,
  writeLimiter,
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const body = getBody<z.infer<typeof createSchema>>(req);

    const count = await query<{ n: number }>("SELECT count(*)::int AS n FROM collections WHERE owner_id = $1", [me]);
    if ((count.rows[0]?.n ?? 0) >= MAX_COLLECTIONS) {
      throw new HttpError(400, `You can have up to ${MAX_COLLECTIONS} collections.`, "limit_reached");
    }

    const title = sanitizeUserText(body.title, 80);
    if (!title) throw new HttpError(400, "Please give the collection a title.", "validation");
    const description = body.description ? sanitizeUserText(body.description, 500) : null;

    const inserted = await query<{ id: string }>(
      "INSERT INTO collections (owner_id, title, description, visibility) VALUES ($1, $2, $3, $4) RETURNING id",
      [me, title, description || null, body.visibility],
    );
    const row = await loadCollection(inserted.rows[0]!.id, me);
    res.status(201).json({ collection: serializeCollection(row, me) });
  }),
);

collectionsRouter.get(
  "/:id",
  optionalAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    res.json({ collection: serializeCollection(await loadCollection(id, viewerId), viewerId) });
  }),
);

collectionsRouter.patch(
  "/:id",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(updateSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const body = getBody<z.infer<typeof updateSchema>>(req);
    await assertOwnsCollection(id, me);

    const title = body.title !== undefined ? sanitizeUserText(body.title, 80) : null;
    if (body.title !== undefined && !title) throw new HttpError(400, "Please give the collection a title.", "validation");
    const hasDescription = body.description !== undefined;

    await query(
      `UPDATE collections
          SET title = COALESCE($2, title),
              description = CASE WHEN $3::boolean THEN $4 ELSE description END,
              visibility = COALESCE($5, visibility)
        WHERE id = $1`,
      [id, title, hasDescription, body.description ? sanitizeUserText(body.description, 500) || null : null, body.visibility ?? null],
    );
    res.json({ collection: serializeCollection(await loadCollection(id, me), me) });
  }),
);

collectionsRouter.delete(
  "/:id",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const result = await query("DELETE FROM collections WHERE id = $1 AND owner_id = $2", [id, me]);
    if (!result.rowCount) throw new HttpError(404, "Collection not found.", "not_found");
    res.json({ deleted: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Marks inside a collection                                            */
/* ------------------------------------------------------------------ */

collectionsRouter.get(
  "/:id/marks",
  optionalAuth,
  validate(idParams, "params"),
  validate(pageQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const qy = getQuery<z.infer<typeof pageQuerySchema>>(req);
    await loadCollection(id, viewerId);

    const params: unknown[] = [viewerId, id];
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "m.created_at", "m.id");
    params.push(qy.limit + 1);
    const result = await query<MarkRow>(
      `${markSelectSql("$1")} JOIN collection_marks cm ON cm.mark_id = m.id
        WHERE cm.collection_id = $2::uuid AND ${canViewMarkSql("$1")} ${cursorSql}
        ORDER BY m.created_at DESC, m.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({ items: await serializeMarks(page.items, viewerId), nextCursor: page.nextCursor });
  }),
);

collectionsRouter.post(
  "/:id/marks",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(addMarkSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const { markId } = getBody<z.infer<typeof addMarkSchema>>(req);
    await assertOwnsCollection(id, me);
    await assertCanViewMark(markId, me);
    if ((await countCollectionMarks(id)) >= MAX_MARKS_PER_COLLECTION) {
      throw new HttpError(400, `A collection can hold up to ${MAX_MARKS_PER_COLLECTION} marks.`, "limit_reached");
    }
    const inserted = await query("INSERT INTO collection_marks (collection_id, mark_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [id, markId]);
    if (inserted.rowCount) await query("UPDATE collections SET updated_at = now() WHERE id = $1", [id]);
    res.status(201).json({ added: (inserted.rowCount ?? 0) > 0 });
  }),
);

collectionsRouter.delete(
  "/:id/marks/:markId",
  requireAuth,
  writeLimiter,
  validate(collectionMarkParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id, markId } = getParams<z.infer<typeof collectionMarkParams>>(req);
    await assertOwnsCollection(id, me);
    const removed = await query("DELETE FROM collection_marks WHERE collection_id = $1 AND mark_id = $2", [id, markId]);
    if (removed.rowCount) await query("UPDATE collections SET updated_at = now() WHERE id = $1", [id]);
    res.json({ removed: (removed.rowCount ?? 0) > 0 });
  }),
);

// File: server/src/modules/collections/collections.ts
// End of file