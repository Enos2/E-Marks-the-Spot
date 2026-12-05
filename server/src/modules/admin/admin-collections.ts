/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/admin/admin-collections.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The moderators' tools for COLLECTIONS: look through shared collections and hide, remove or restore them. It is mounted inside the collections router at
 *   /api/v1/collections/admin (so app.ts did not need to change).
 *
 * DETAILED EXPLANATION:
 *   Every route here needs: a signed-in member, with an admin role, holding the permission "content.moderate" (the same permission used for marks). Checked on every request.
 *   GET  /            list shared collections, newest first (20 per page; ?q= searches title, description and owner; ?moderation=ok|hidden|removed filters).
 *                     PRIVACY: only collections that are NOT private are listed. A private collection is visible to nobody but its owner, so there is nothing to moderate and moderators
 *                     never see its title.
 *   POST /:id/moderate  body {status: "ok" | "hidden" | "removed", reason}. Changes the state and:
 *                     - when hiding or removing, marks every OPEN report about that collection as resolved by this moderator (the reports queue stays tidy);
 *                     - tells the owner with a notification (type "moderation.collection", always delivered) that includes the moderator's reason;
 *                     - writes the audit log entry "admin.collection_moderated" with the old and new state, the reason and how many reports were closed.
 *   Moderating CONTENT does not apply the rank rule used for people (suspending a person needs a higher rank than the person; hiding a collection does not).
 *
 * CONNECTS TO: middleware (requireAuth, requireAdmin, requirePermission, recordAudit), lib/pagination, lib/notify, collections.ts (mounts this router).
 *
 * AI NOTE: Keep the router-level guard (router.use) at the top so a future route cannot forget it. Escape LIKE wildcards in search text.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import {
  HttpError,
  asyncHandler,
  recordAudit,
  requireAdmin,
  requireAuth,
  requirePermission,
  validate,
  writeLimiter,
} from "../../middleware/security-middleware";
import { applyCursor, buildPage, decodeCursor, pageQuerySchema } from "../../lib/pagination";
import { notifyUser } from "../../lib/notify";

export const adminCollectionsRouter = Router();

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;
const getBody = <T>(req: Request): T => req.body as unknown as T;

// Every route below is for admins who may moderate content.
adminCollectionsRouter.use(requireAuth, requireAdmin, requirePermission("content.moderate"));

const listQuery = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  moderation: z.enum(["ok", "hidden", "removed"]).optional(),
});
const idParams = z.object({ id: z.string().uuid() });
const moderateSchema = z
  .object({
    status: z.enum(["ok", "hidden", "removed"]),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

interface AdminCollectionRow {
  id: string;
  title: string;
  description: string | null;
  visibility: string;
  moderation_status: string;
  created_at: Date;
  cursor_t: string;
  owner: string;
  mark_count: number;
}

adminCollectionsRouter.get(
  "/",
  validate(listQuery, "query"),
  asyncHandler(async (req, res) => {
    const qy = getQuery<z.infer<typeof listQuery>>(req);
    const params: unknown[] = [];
    let where = "c.visibility <> 'private'";
    if (qy.q) {
      params.push(`%${qy.q.replace(/[\\%_]/g, "\\$&")}%`);
      where += ` AND (c.title ILIKE $${params.length} OR c.description ILIKE $${params.length} OR co.username::text ILIKE $${params.length})`;
    }
    if (qy.moderation) {
      params.push(qy.moderation);
      where += ` AND c.moderation_status = $${params.length}`;
    }
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "c.created_at", "c.id");
    params.push(qy.limit + 1);

    const result = await query<AdminCollectionRow>(
      `SELECT c.id, c.title, c.description, c.visibility, c.moderation_status, c.created_at, c.created_at::text AS cursor_t,
              co.username::text AS owner,
              (SELECT count(*)::int FROM collection_marks cm WHERE cm.collection_id = c.id) AS mark_count
         FROM collections c JOIN users co ON co.id = c.owner_id
        WHERE ${where} ${cursorSql}
        ORDER BY c.created_at DESC, c.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({
      items: page.items.map((row) => ({
        id: row.id,
        title: row.title,
        snippet: row.description ? row.description.slice(0, 140) : null,
        visibility: row.visibility,
        moderation: row.moderation_status,
        owner: row.owner,
        markCount: row.mark_count,
        createdAt: row.created_at,
      })),
      nextCursor: page.nextCursor,
    });
  }),
);

adminCollectionsRouter.post(
  "/:id/moderate",
  writeLimiter,
  validate(idParams, "params"),
  validate(moderateSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const body = getBody<z.infer<typeof moderateSchema>>(req);

    const found = await query<{ owner_id: string; title: string; moderation_status: string }>(
      "SELECT owner_id, title, moderation_status FROM collections WHERE id = $1",
      [id],
    );
    const collection = found.rows[0];
    if (!collection) throw new HttpError(404, "Collection not found.", "not_found");

    await query("UPDATE collections SET moderation_status = $2 WHERE id = $1", [id, body.status]);

    let resolvedReports = 0;
    if (body.status !== "ok") {
      const closed = await query(
        `UPDATE reports SET status = 'resolved', handled_by = $2, handled_at = now()
          WHERE target_type = 'collection' AND target_id = $1 AND status = 'open'`,
        [id, me],
      );
      resolvedReports = closed.rowCount ?? 0;
    }

    await recordAudit(req, {
      action: "admin.collection_moderated",
      targetType: "collection",
      targetId: id,
      metadata: { from: collection.moderation_status, to: body.status, reason: body.reason, resolvedReports },
    });

    if (body.status !== "ok" && collection.owner_id !== me) {
      await notifyUser(collection.owner_id, {
        type: "moderation.collection",
        title: body.status === "hidden" ? "Your collection was hidden" : "Your collection was removed",
        body: `"${collection.title.slice(0, 80)}" breaks the community rules. Reason: ${body.reason}`,
        data: { collectionId: id },
      });
    }

    res.json({ ok: true, status: body.status, resolvedReports });
  }),
);

// File: server/src/modules/admin/admin-collections.ts
// End of file