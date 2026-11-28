/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/social/social.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The social layer: likes, comments (with replies), reshares, follows and friend requests, blocking, reporting, and the home feed.
 *   Mounted at /api/v1/social.
 *
 * DETAILED EXPLANATION:
 *   LIKES        POST/DELETE /marks/:id/like        GET /marks/:id/likes (who liked, paged)
 *   COMMENTS     GET /marks/:id/comments (top-level, newest first; ?parentId= for replies)    POST /marks/:id/comments {body, parentId?}
 *                DELETE /comments/:commentId (the author or the mark's owner). Replies go only one level deep.
 *                When AI is configured, new comments are screened by lib/ai-client.moderateText (fails open).
 *   RESHARES     POST/DELETE /marks/:id/reshare {caption?} - only PUBLIC marks that are not yours.   GET /marks/:id/reshares
 *   FOLLOWS      POST/DELETE /users/:id/follow. If the other person's follow policy is "approval" the follow is a REQUEST.
 *                GET /follow-requests, POST /follow-requests/:userId/accept, DELETE /follow-requests/:userId (reject),
 *                DELETE /followers/:userId (remove a follower), GET /users/:id/followers, GET /users/:id/following, GET /friends (mutual).
 *                Private accounts (approval policy) show their follower lists only to approved followers.
 *   BLOCKS       POST/DELETE /users/:id/block, GET /blocks. Blocking removes follows in both directions and hides everything both ways.
 *   REPORTS      POST /reports {targetType: user|mark|comment|media, targetId, reason}. Max 20 per day. Moderators handle them in the admin module.
 *   FEED         GET /feed - marks from people you follow plus things they reshared, newest first, with privacy and blocks applied.
 *   Counters (like_count, comment_count, reshare_count) are updated in the SAME transaction as the row they count.
 *   Notifications (in-app + push) go to the mark's owner or the target person, never to yourself, and never across a block.
 *
 * CONNECTS TO: lib/visibility (who can see what), lib/mark-view (feed cards), lib/notify, lib/ai-client, lib/pagination.
 *
 * AI NOTE: Every action on a mark starts with assertCanViewMark() so you cannot like/comment on something you cannot see.
 *          Return 404 for blocked or hidden people and marks - never reveal that they exist.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { aiConfigured } from "../../config/config";
import { query, withTransaction } from "../../db/database";
import { HttpError, asyncHandler, optionalAuth, requireAuth, validate, writeLimiter } from "../../middleware/security-middleware";
import { sanitizeUserText } from "../../security/security-core";
import { moderateText } from "../../lib/ai-client";
import { applyCursor, buildPage, decodeCursor, pageQuerySchema } from "../../lib/pagination";
import { notifyUser } from "../../lib/notify";
import { assertCanInteract, assertCanViewMark, canViewMarkSql } from "../../lib/visibility";
import { markSelectSql, serializeMarks, type MarkRow } from "../../lib/mark-view";

export const socialRouter = Router();

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const markParams = z.object({ id: z.string().uuid() });
const userIdParams = z.object({ id: z.string().uuid() });
const userParams = z.object({ userId: z.string().uuid() });
const commentParams = z.object({ commentId: z.string().uuid() });

const commentsQuerySchema = pageQuerySchema.extend({ parentId: z.string().uuid().optional() });
const createCommentSchema = z
  .object({ body: z.string().trim().min(1).max(1000), parentId: z.string().uuid().optional() })
  .strict();
const reshareSchema = z.object({ caption: z.string().trim().max(500).optional() }).strict();
const reportSchema = z
  .object({
    targetType: z.enum(["user", "mark", "comment", "media"]),
    targetId: z.string().uuid(),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

async function displayNameOf(userId: string): Promise<string> {
  const r = await query<{ display_name: string }>("SELECT display_name FROM users WHERE id = $1", [userId]);
  return r.rows[0]?.display_name ?? "Someone";
}

interface TargetUser {
  id: string;
  follow_policy: string;
  display_name: string;
}

async function getActiveUser(id: string): Promise<TargetUser> {
  const r = await query<TargetUser>("SELECT id, follow_policy, display_name FROM users WHERE id = $1 AND status = 'active'", [id]);
  const user = r.rows[0];
  if (!user) throw new HttpError(404, "User not found.", "not_found");
  return user;
}

const notBlockedSql = (viewerParam: string, userColumn: string): string =>
  `NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${viewerParam}::uuid AND b.blocked_id = ${userColumn})
                                         OR (b.blocker_id = ${userColumn} AND b.blocked_id = ${viewerParam}::uuid))`;

/* ------------------------------------------------------------------ */
/* Likes                                                                */
/* ------------------------------------------------------------------ */

socialRouter.post(
  "/marks/:id/like",
  requireAuth,
  writeLimiter,
  validate(markParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof markParams>>(req);
    const mark = await assertCanViewMark(id, me);

    const likeCount = await withTransaction(async (client) => {
      const inserted = await client.query("INSERT INTO mark_likes (mark_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [id, me]);
      if (inserted.rowCount) await client.query("UPDATE marks SET like_count = like_count + 1 WHERE id = $1", [id]);
      const current = await client.query<{ like_count: number }>("SELECT like_count FROM marks WHERE id = $1", [id]);
      return { count: current.rows[0]?.like_count ?? 0, isNew: (inserted.rowCount ?? 0) > 0 };
    });

    if (likeCount.isNew && mark.owner_id !== me) {
      await notifyUser(mark.owner_id, {
        type: "mark.liked",
        title: "New like",
        body: `${await displayNameOf(me)} liked "${mark.title}"`,
        data: { markId: id, userId: me },
      });
    }
    res.json({ liked: true, likes: likeCount.count });
  }),
);

socialRouter.delete(
  "/marks/:id/like",
  requireAuth,
  validate(markParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof markParams>>(req);
    const likes = await withTransaction(async (client) => {
      const removed = await client.query("DELETE FROM mark_likes WHERE mark_id = $1 AND user_id = $2", [id, me]);
      if (removed.rowCount) await client.query("UPDATE marks SET like_count = GREATEST(like_count - 1, 0) WHERE id = $1", [id]);
      const current = await client.query<{ like_count: number }>("SELECT like_count FROM marks WHERE id = $1", [id]);
      return current.rows[0]?.like_count ?? 0;
    });
    res.json({ liked: false, likes });
  }),
);

socialRouter.get(
  "/marks/:id/likes",
  optionalAuth,
  validate(markParams, "params"),
  validate(pageQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const { id } = getParams<z.infer<typeof markParams>>(req);
    const qy = getQuery<z.infer<typeof pageQuerySchema>>(req);
    await assertCanViewMark(id, viewerId);

    const params: unknown[] = [id, viewerId];
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "l.created_at", "l.user_id");
    params.push(qy.limit + 1);
    const result = await query<{ id: string; username: string; display_name: string; avatar_url: string | null; cursor_t: string }>(
      `SELECT l.user_id AS id, u.username, u.display_name, u.avatar_url, l.created_at::text AS cursor_t
         FROM mark_likes l JOIN users u ON u.id = l.user_id
        WHERE l.mark_id = $1 AND u.status = 'active' AND ${notBlockedSql("$2", "u.id")} ${cursorSql}
        ORDER BY l.created_at DESC, l.user_id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({
      items: page.items.map((r) => ({ id: r.id, username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url })),
      nextCursor: page.nextCursor,
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Comments                                                             */
/* ------------------------------------------------------------------ */

socialRouter.get(
  "/marks/:id/comments",
  optionalAuth,
  validate(markParams, "params"),
  validate(commentsQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const { id } = getParams<z.infer<typeof markParams>>(req);
    const qy = getQuery<z.infer<typeof commentsQuerySchema>>(req);
    await assertCanViewMark(id, viewerId);

    const params: unknown[] = [id, viewerId];
    let parentSql = "c.parent_id IS NULL";
    if (qy.parentId) {
      params.push(qy.parentId);
      parentSql = `c.parent_id = $${params.length}`;
    }
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "c.created_at", "c.id");
    params.push(qy.limit + 1);

    const result = await query<{
      id: string;
      parent_id: string | null;
      body: string;
      created_at: Date;
      cursor_t: string;
      author_id: string;
      username: string;
      display_name: string;
      avatar_url: string | null;
      reply_count: number;
    }>(
      `SELECT c.id, c.parent_id, c.body, c.created_at, c.created_at::text AS cursor_t,
              a.id AS author_id, a.username, a.display_name, a.avatar_url,
              (SELECT count(*)::int FROM mark_comments r WHERE r.parent_id = c.id AND r.deleted_at IS NULL) AS reply_count
         FROM mark_comments c JOIN users a ON a.id = c.author_id
        WHERE c.mark_id = $1 AND c.deleted_at IS NULL AND a.status = 'active' AND ${parentSql} AND ${notBlockedSql("$2", "c.author_id")} ${cursorSql}
        ORDER BY c.created_at DESC, c.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({
      items: page.items.map((c) => ({
        id: c.id,
        parentId: c.parent_id,
        body: c.body,
        createdAt: c.created_at,
        replyCount: c.reply_count,
        isMine: c.author_id === viewerId,
        author: { id: c.author_id, username: c.username, displayName: c.display_name, avatarUrl: c.avatar_url },
      })),
      nextCursor: page.nextCursor,
    });
  }),
);

socialRouter.post(
  "/marks/:id/comments",
  requireAuth,
  writeLimiter,
  validate(markParams, "params"),
  validate(createCommentSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof markParams>>(req);
    const b = req.body as z.infer<typeof createCommentSchema>;
    const mark = await assertCanViewMark(id, me);

    const body = sanitizeUserText(b.body, 1000);
    if (!body) throw new HttpError(400, "A comment cannot be empty.", "validation_error");

    if (aiConfigured) {
      const verdict = await moderateText(body);
      if (verdict.flagged) {
        throw new HttpError(400, "That comment looks like it breaks our community rules. Please rephrase it.", "content_flagged");
      }
    }

    let parentAuthor: string | null = null;
    if (b.parentId) {
      const parent = await query<{ author_id: string; parent_id: string | null }>(
        "SELECT author_id, parent_id FROM mark_comments WHERE id = $1 AND mark_id = $2 AND deleted_at IS NULL",
        [b.parentId, id],
      );
      const p = parent.rows[0];
      if (!p) throw new HttpError(404, "The comment you are replying to was not found.", "not_found");
      if (p.parent_id) throw new HttpError(400, "Replies can only go one level deep.", "validation_error");
      await assertCanInteract(me, p.author_id);
      parentAuthor = p.author_id;
    }

    const commentId = await withTransaction(async (client) => {
      const inserted = await client.query<{ id: string }>(
        "INSERT INTO mark_comments (mark_id, author_id, parent_id, body) VALUES ($1, $2, $3, $4) RETURNING id",
        [id, me, b.parentId ?? null, body],
      );
      await client.query("UPDATE marks SET comment_count = comment_count + 1 WHERE id = $1", [id]);
      return inserted.rows[0]!.id;
    });

    const name = await displayNameOf(me);
    const targets = new Set<string>();
    if (mark.owner_id !== me) targets.add(mark.owner_id);
    if (parentAuthor && parentAuthor !== me) targets.add(parentAuthor);
    for (const userId of targets) {
      await notifyUser(userId, {
        type: userId === parentAuthor ? "comment.replied" : "mark.commented",
        title: userId === parentAuthor ? "New reply" : "New comment",
        body: `${name}: ${body.slice(0, 100)}`,
        data: { markId: id, commentId, userId: me },
      });
    }
    res.status(201).json({ comment: { id: commentId, parentId: b.parentId ?? null, body, isMine: true } });
  }),
);

socialRouter.delete(
  "/comments/:commentId",
  requireAuth,
  validate(commentParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { commentId } = getParams<z.infer<typeof commentParams>>(req);
    const found = await query<{ author_id: string; mark_id: string; owner_id: string }>(
      `SELECT c.author_id, c.mark_id, m.owner_id FROM mark_comments c JOIN marks m ON m.id = c.mark_id
        WHERE c.id = $1 AND c.deleted_at IS NULL`,
      [commentId],
    );
    const c = found.rows[0];
    if (!c || (c.author_id !== me && c.owner_id !== me)) throw new HttpError(404, "Comment not found.", "not_found");

    await withTransaction(async (client) => {
      const removed = await client.query(
        "UPDATE mark_comments SET deleted_at = now() WHERE (id = $1 OR parent_id = $1) AND deleted_at IS NULL",
        [commentId],
      );
      await client.query("UPDATE marks SET comment_count = GREATEST(comment_count - $2, 0) WHERE id = $1", [c.mark_id, removed.rowCount ?? 1]);
    });
    res.status(204).end();
  }),
);

/* ------------------------------------------------------------------ */
/* Reshares                                                             */
/* ------------------------------------------------------------------ */

socialRouter.post(
  "/marks/:id/reshare",
  requireAuth,
  writeLimiter,
  validate(markParams, "params"),
  validate(reshareSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof markParams>>(req);
    const b = req.body as z.infer<typeof reshareSchema>;
    const mark = await assertCanViewMark(id, me);
    if (mark.visibility !== "public") throw new HttpError(400, "Only public marks can be reshared.", "not_public");
    if (mark.owner_id === me) throw new HttpError(400, "You cannot reshare your own mark.", "validation_error");

    const result = await withTransaction(async (client) => {
      const inserted = await client.query(
        "INSERT INTO mark_reshares (mark_id, user_id, caption) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        [id, me, b.caption ? sanitizeUserText(b.caption, 500) : null],
      );
      if (inserted.rowCount) await client.query("UPDATE marks SET reshare_count = reshare_count + 1 WHERE id = $1", [id]);
      const current = await client.query<{ reshare_count: number }>("SELECT reshare_count FROM marks WHERE id = $1", [id]);
      return { reshares: current.rows[0]?.reshare_count ?? 0, isNew: (inserted.rowCount ?? 0) > 0 };
    });

    if (result.isNew) {
      await notifyUser(mark.owner_id, {
        type: "mark.reshared",
        title: "Your mark was reshared",
        body: `${await displayNameOf(me)} reshared "${mark.title}"`,
        data: { markId: id, userId: me },
      });
    }
    res.json({ reshared: true, reshares: result.reshares });
  }),
);

socialRouter.delete(
  "/marks/:id/reshare",
  requireAuth,
  validate(markParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof markParams>>(req);
    const reshares = await withTransaction(async (client) => {
      const removed = await client.query("DELETE FROM mark_reshares WHERE mark_id = $1 AND user_id = $2", [id, me]);
      if (removed.rowCount) await client.query("UPDATE marks SET reshare_count = GREATEST(reshare_count - 1, 0) WHERE id = $1", [id]);
      const current = await client.query<{ reshare_count: number }>("SELECT reshare_count FROM marks WHERE id = $1", [id]);
      return current.rows[0]?.reshare_count ?? 0;
    });
    res.json({ reshared: false, reshares });
  }),
);

socialRouter.get(
  "/marks/:id/reshares",
  optionalAuth,
  validate(markParams, "params"),
  validate(pageQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const viewerId = req.auth?.userId ?? null;
    const { id } = getParams<z.infer<typeof markParams>>(req);
    const qy = getQuery<z.infer<typeof pageQuerySchema>>(req);
    await assertCanViewMark(id, viewerId);
    const params: unknown[] = [id, viewerId];
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "r.created_at", "r.id");
    params.push(qy.limit + 1);
    const result = await query<{ id: string; caption: string | null; username: string; display_name: string; avatar_url: string | null; cursor_t: string }>(
      `SELECT r.id, r.caption, u.username, u.display_name, u.avatar_url, r.created_at::text AS cursor_t
         FROM mark_reshares r JOIN users u ON u.id = r.user_id
        WHERE r.mark_id = $1 AND u.status = 'active' AND ${notBlockedSql("$2", "u.id")} ${cursorSql}
        ORDER BY r.created_at DESC, r.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({
      items: page.items.map((r) => ({ id: r.id, caption: r.caption, username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url })),
      nextCursor: page.nextCursor,
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Follows, requests, friends                                           */
/* ------------------------------------------------------------------ */

socialRouter.post(
  "/users/:id/follow",
  requireAuth,
  writeLimiter,
  validate(userIdParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof userIdParams>>(req);
    if (id === me) throw new HttpError(400, "You cannot follow yourself.", "validation_error");
    const target = await getActiveUser(id);
    await assertCanInteract(me, id);

    const status = target.follow_policy === "approval" ? "pending" : "accepted";
    const inserted = await query(
      "INSERT INTO follows (follower_id, followee_id, status) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [me, id, status],
    );
    if (inserted.rowCount) {
      const name = await displayNameOf(me);
      await notifyUser(id, {
        type: status === "pending" ? "follow.request" : "follow.new",
        title: status === "pending" ? "Follow request" : "New follower",
        body: status === "pending" ? `${name} wants to follow you` : `${name} started following you`,
        data: { userId: me },
      });
    }
    const current = await query<{ status: string }>("SELECT status FROM follows WHERE follower_id = $1 AND followee_id = $2", [me, id]);
    res.json({ status: current.rows[0]?.status ?? status });
  }),
);

socialRouter.delete(
  "/users/:id/follow",
  requireAuth,
  validate(userIdParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof userIdParams>>(req);
    await query("DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2", [req.auth!.userId, id]);
    res.status(204).end();
  }),
);

socialRouter.get(
  "/follow-requests",
  requireAuth,
  validate(pageQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const qy = getQuery<z.infer<typeof pageQuerySchema>>(req);
    const params: unknown[] = [req.auth!.userId];
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "f.created_at", "f.follower_id");
    params.push(qy.limit + 1);
    const result = await query<{ id: string; username: string; display_name: string; avatar_url: string | null; cursor_t: string }>(
      `SELECT f.follower_id AS id, u.username, u.display_name, u.avatar_url, f.created_at::text AS cursor_t
         FROM follows f JOIN users u ON u.id = f.follower_id
        WHERE f.followee_id = $1 AND f.status = 'pending' AND u.status = 'active' ${cursorSql}
        ORDER BY f.created_at DESC, f.follower_id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({
      items: page.items.map((r) => ({ id: r.id, username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url })),
      nextCursor: page.nextCursor,
    });
  }),
);

socialRouter.post(
  "/follow-requests/:userId/accept",
  requireAuth,
  validate(userParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { userId } = getParams<z.infer<typeof userParams>>(req);
    const result = await query(
      "UPDATE follows SET status = 'accepted' WHERE follower_id = $1 AND followee_id = $2 AND status = 'pending'",
      [userId, me],
    );
    if (!result.rowCount) throw new HttpError(404, "Request not found.", "not_found");
    await notifyUser(userId, {
      type: "follow.accepted",
      title: "Request accepted",
      body: `${await displayNameOf(me)} accepted your follow request`,
      data: { userId: me },
    });
    res.json({ ok: true });
  }),
);

socialRouter.delete(
  "/follow-requests/:userId",
  requireAuth,
  validate(userParams, "params"),
  asyncHandler(async (req, res) => {
    const { userId } = getParams<z.infer<typeof userParams>>(req);
    await query("DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2 AND status = 'pending'", [userId, req.auth!.userId]);
    res.status(204).end();
  }),
);

socialRouter.delete(
  "/followers/:userId",
  requireAuth,
  validate(userParams, "params"),
  asyncHandler(async (req, res) => {
    const { userId } = getParams<z.infer<typeof userParams>>(req);
    await query("DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2", [userId, req.auth!.userId]);
    res.status(204).end();
  }),
);

async function sendUserList(
  req: Request,
  res: import("express").Response,
  targetId: string,
  direction: "followers" | "following",
): Promise<void> {
  const viewerId = req.auth!.userId;
  const qy = getQuery<z.infer<typeof pageQuerySchema>>(req);
  const target = await getActiveUser(targetId);
  await assertCanInteract(viewerId, targetId);

  if (target.follow_policy === "approval" && viewerId !== targetId) {
    const approved = await query("SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2 AND status = 'accepted'", [viewerId, targetId]);
    if (!approved.rowCount) throw new HttpError(403, "This account is private.", "private_account");
  }

  const personColumn = direction === "followers" ? "f.follower_id" : "f.followee_id";
  const targetColumn = direction === "followers" ? "f.followee_id" : "f.follower_id";
  const params: unknown[] = [viewerId, targetId];
  const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "f.created_at", personColumn);
  params.push(qy.limit + 1);
  const result = await query<{ id: string; username: string; display_name: string; avatar_url: string | null; cursor_t: string }>(
    `SELECT ${personColumn} AS id, u.username, u.display_name, u.avatar_url, f.created_at::text AS cursor_t
       FROM follows f JOIN users u ON u.id = ${personColumn}
      WHERE ${targetColumn} = $2 AND f.status = 'accepted' AND u.status = 'active' AND ${notBlockedSql("$1", "u.id")} ${cursorSql}
      ORDER BY f.created_at DESC, ${personColumn} DESC LIMIT $${params.length}`,
    params,
  );
  const page = buildPage(result.rows, qy.limit);
  res.json({
    items: page.items.map((r) => ({ id: r.id, username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url })),
    nextCursor: page.nextCursor,
  });
}

socialRouter.get(
  "/users/:id/followers",
  requireAuth,
  validate(userIdParams, "params"),
  validate(pageQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    await sendUserList(req, res, getParams<z.infer<typeof userIdParams>>(req).id, "followers");
  }),
);

socialRouter.get(
  "/users/:id/following",
  requireAuth,
  validate(userIdParams, "params"),
  validate(pageQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    await sendUserList(req, res, getParams<z.infer<typeof userIdParams>>(req).id, "following");
  }),
);

socialRouter.get(
  "/friends",
  requireAuth,
  validate(pageQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const qy = getQuery<z.infer<typeof pageQuerySchema>>(req);
    const params: unknown[] = [me];
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "f1.created_at", "f1.followee_id");
    params.push(qy.limit + 1);
    const result = await query<{ id: string; username: string; display_name: string; avatar_url: string | null; cursor_t: string }>(
      `SELECT f1.followee_id AS id, u.username, u.display_name, u.avatar_url, f1.created_at::text AS cursor_t
         FROM follows f1
         JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
         JOIN users u ON u.id = f1.followee_id
        WHERE f1.follower_id = $1 AND f1.status = 'accepted' AND f2.status = 'accepted' AND u.status = 'active'
          AND ${notBlockedSql("$1", "u.id")} ${cursorSql}
        ORDER BY f1.created_at DESC, f1.followee_id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({
      items: page.items.map((r) => ({ id: r.id, username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url })),
      nextCursor: page.nextCursor,
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Blocks                                                               */
/* ------------------------------------------------------------------ */

socialRouter.post(
  "/users/:id/block",
  requireAuth,
  writeLimiter,
  validate(userIdParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof userIdParams>>(req);
    if (id === me) throw new HttpError(400, "You cannot block yourself.", "validation_error");
    const exists = await query("SELECT 1 FROM users WHERE id = $1 AND status <> 'deleted'", [id]);
    if (!exists.rowCount) throw new HttpError(404, "User not found.", "not_found");

    await withTransaction(async (client) => {
      await client.query("INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [me, id]);
      await client.query(
        "DELETE FROM follows WHERE (follower_id = $1 AND followee_id = $2) OR (follower_id = $2 AND followee_id = $1)",
        [me, id],
      );
    });
    res.status(204).end();
  }),
);

socialRouter.delete(
  "/users/:id/block",
  requireAuth,
  validate(userIdParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof userIdParams>>(req);
    await query("DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2", [req.auth!.userId, id]);
    res.status(204).end();
  }),
);

socialRouter.get(
  "/blocks",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query(
      `SELECT u.id, u.username, u.display_name, u.avatar_url, b.created_at
         FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = $1 ORDER BY b.created_at DESC LIMIT 200`,
      [req.auth!.userId],
    );
    res.json({
      items: result.rows.map((r) => ({ id: r.id, username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url, blockedAt: r.created_at })),
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Reports                                                              */
/* ------------------------------------------------------------------ */

socialRouter.post(
  "/reports",
  requireAuth,
  writeLimiter,
  validate(reportSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const b = req.body as z.infer<typeof reportSchema>;

    const today = await query<{ n: number }>(
      "SELECT count(*)::int AS n FROM reports WHERE reporter_id = $1 AND created_at > now() - interval '24 hours'",
      [me],
    );
    if ((today.rows[0]?.n ?? 0) >= 20) throw new HttpError(429, "You have sent many reports today. Please try again tomorrow.", "daily_limit");

    // The reporter must be able to see what they report (and it must exist).
    if (b.targetType === "user") {
      if (b.targetId === me) throw new HttpError(400, "You cannot report yourself.", "validation_error");
      const u = await query("SELECT 1 FROM users WHERE id = $1 AND status <> 'deleted'", [b.targetId]);
      if (!u.rowCount) throw new HttpError(404, "Not found.", "not_found");
    } else if (b.targetType === "mark") {
      await assertCanViewMark(b.targetId, me);
    } else if (b.targetType === "comment") {
      const c = await query<{ mark_id: string }>("SELECT mark_id FROM mark_comments WHERE id = $1 AND deleted_at IS NULL", [b.targetId]);
      if (!c.rows[0]) throw new HttpError(404, "Not found.", "not_found");
      await assertCanViewMark(c.rows[0].mark_id, me);
    } else {
      const m = await query<{ mark_id: string }>("SELECT mark_id FROM mark_media WHERE id = $1", [b.targetId]);
      if (!m.rows[0]) throw new HttpError(404, "Not found.", "not_found");
      await assertCanViewMark(m.rows[0].mark_id, me);
    }

    const duplicate = await query(
      "SELECT 1 FROM reports WHERE reporter_id = $1 AND target_type = $2 AND target_id = $3 AND status = 'open'",
      [me, b.targetType, b.targetId],
    );
    if (!duplicate.rowCount) {
      await query("INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES ($1, $2, $3, $4)", [
        me,
        b.targetType,
        b.targetId,
        sanitizeUserText(b.reason, 1000),
      ]);
    }
    res.status(202).json({ ok: true, message: "Thank you. Our moderators will review this." });
  }),
);

/* ------------------------------------------------------------------ */
/* Home feed                                                            */
/* ------------------------------------------------------------------ */

socialRouter.get(
  "/feed",
  requireAuth,
  validate(pageQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const qy = getQuery<z.infer<typeof pageQuerySchema>>(req);

    const params: unknown[] = [me];
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "i.activity_at", "i.item_id");
    params.push(qy.limit + 1);

    const items = await query<{
      id: string;
      cursor_t: string;
      mark_id: string;
      activity_at: Date;
      reshared_by: string | null;
      reshare_caption: string | null;
      ru_username: string | null;
      ru_display_name: string | null;
    }>(
      `SELECT i.item_id AS id, i.activity_at::text AS cursor_t, i.activity_at, i.mark_id, i.reshared_by, i.caption AS reshare_caption,
              ru.username AS ru_username, ru.display_name AS ru_display_name
         FROM (
           SELECT m.id AS item_id, m.created_at AS activity_at, m.id AS mark_id, NULL::uuid AS reshared_by, NULL::text AS caption
             FROM marks m
            WHERE m.owner_id IN (SELECT followee_id FROM follows WHERE follower_id = $1 AND status = 'accepted')
           UNION ALL
           SELECT r.id, r.created_at, r.mark_id, r.user_id, r.caption
             FROM mark_reshares r
            WHERE r.user_id IN (SELECT followee_id FROM follows WHERE follower_id = $1 AND status = 'accepted')
         ) i
         JOIN marks m ON m.id = i.mark_id
         JOIN users o ON o.id = m.owner_id
         LEFT JOIN users ru ON ru.id = i.reshared_by
        WHERE ${canViewMarkSql("$1")} ${cursorSql}
        ORDER BY i.activity_at DESC, i.item_id DESC LIMIT $${params.length}`,
      params,
    );

    const page = buildPage(items.rows, qy.limit);
    const markIds = [...new Set(page.items.map((i) => i.mark_id))];
    const markRows = markIds.length
      ? await query<MarkRow>(`${markSelectSql("$1")} WHERE m.id = ANY($2::uuid[]) AND ${canViewMarkSql("$1")}`, [me, markIds])
      : { rows: [] as MarkRow[] };
    const marks = await serializeMarks(markRows.rows, me);
    const byId = new Map(marks.map((m) => [m.id, m]));

    res.json({
      items: page.items
        .map((i) => {
          const mark = byId.get(i.mark_id);
          if (!mark) return null;
          return {
            id: i.id,
            activityAt: i.activity_at,
            reshare: i.reshared_by
              ? { by: { id: i.reshared_by, username: i.ru_username, displayName: i.ru_display_name }, caption: i.reshare_caption }
              : null,
            mark,
          };
        })
        .filter((x) => x !== null),
      nextCursor: page.nextCursor,
    });
  }),
);

// File: server/src/modules/social/social.ts
// End of file