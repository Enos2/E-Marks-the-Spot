/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/admin/admin.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Everything the team needs to run E Marks the Spot safely: dashboard numbers, user management with RANKED admin roles, reports and content
 *   moderation, treasure hunt moderation, help-alert review, the audit log, settings (AI on/off and limits, announcement banner), the
 *   scheduled cleanup job, and two small PUBLIC endpoints (announcement and feature flags).
 *   Exports: adminRouter (mounted at /api/v1/admin), publicMetaRouter (mounted at /api/v1/meta) and runMaintenance() (called by the scheduler).
 *
 * DETAILED EXPLANATION:
 *   ACCESS RULES - every /admin route requires: (1) a signed-in ACTIVE user, (2) an admin role (support 30, moderator 50, admin 80, super_admin 100),
 *   and (3) the specific PERMISSION for that action (permissions are stored in the database, see migrations 001 and 002).
 *   RANK RULE: a person can only act on accounts of STRICTLY LOWER rank, never on their own account. Roles can only be assigned if the new role's rank
 *   is also strictly below the actor's rank, so nobody can create an equal or a higher admin. Every sensitive action is written to the AUDIT LOG with
 *   the reason and the request id.
 *   SECTIONS
 *     STATS       GET /stats                                  dashboard numbers and 14-day charts
 *     USERS       GET /users, /users/:id, /admins, /roles     suspend, unsuspend, ban, unban, force-logout, restore, erase (permanent), change role
 *     REPORTS     GET /reports, /reports/:id                  POST /reports/:id/handle (resolve or dismiss + optional enforcement)
 *     CONTENT     GET /marks, POST /marks/:id/moderate, POST /comments/:id/remove, GET /hunts, POST /hunts/:id/moderate
 *     HELP        GET /help/requests, /help/requests/:id      safety review (a detailed view is audit-logged; the list shows rounded positions)
 *     AUDIT       GET /audit                                  filter by actor, action, target; paged
 *     SETTINGS    GET /settings, GET/PUT /settings/ai, PUT /settings/announcement, POST /maintenance/run
 *   PUBLIC META (no sign-in): GET /meta/announcement (banner text) and GET /meta/features (which features are switched on).
 *   MAINTENANCE (runMaintenance): removes expired tokens, old notifications, expired share links and unused uploads; ends hunts past their end
 *   time; closes stale help alerts; wipes stale helper locations; permanently deletes marks and hunts that were in the trash for 30 days and
 *   accounts deleted for 30 days (including their photos in the cloud). It is safe to run repeatedly.
 *
 * CONNECTS TO: security-middleware (auth, permissions, audit), lib/ai-client (settings cache), modules/media (cloud cleanup), lib/notify.
 *
 * AI NOTE: Every new admin action needs: requirePermission(...), a rank check when it targets a person, and recordAudit(). Never expose password
 *          hashes, 2FA secrets, tokens or emergency-contact data here. Keep the maintenance steps independent (one failing must not stop the rest).
 */
import { Router, type Request } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { aiConfigured, cloudinaryEnabled, env, logger } from "../../config/config";
import { query, withTransaction } from "../../db/database";
import {
  HttpError,
  asyncHandler,
  canActOnRank,
  recordAudit,
  requireAdmin,
  requireAuth,
  requirePermission,
  validate,
} from "../../middleware/security-middleware";
import { sanitizeUserText } from "../../security/security-core";
import { getAiSettings, invalidateAiSettingsCache } from "../../lib/ai-client";
import { notifyUser } from "../../lib/notify";
import { applyCursor, buildPage, decodeCursor, pageQuerySchema } from "../../lib/pagination";
import { roundCoord } from "../../lib/geo";
import { destroyCloudinaryAssets } from "../media/media";

export const adminRouter = Router();
export const publicMetaRouter = Router();

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;
const escapeLike = (value: string): string => value.replace(/!/g, "!!").replace(/%/g, "!%").replace(/_/g, "!_");

// Every admin route needs a signed-in admin. Each route then adds its own permission.
adminRouter.use(requireAuth, requireAdmin);

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const idParams = z.object({ id: z.string().uuid() });
const reason = z.string().trim().min(3).max(500);
const reasonSchema = z.object({ reason }).strict();

const roleNames = ["user", "support", "moderator", "admin"] as const;
const userStatuses = ["active", "suspended", "banned", "deleted"] as const;

const usersQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  status: z.enum(userStatuses).optional(),
  role: z.enum([...roleNames, "super_admin"]).optional(),
});
const roleChangeSchema = z.object({ role: z.enum(roleNames), reason }).strict();
const eraseSchema = z.object({ confirm: z.literal("ERASE"), reason }).strict();

const reportsQuerySchema = pageQuerySchema.extend({
  status: z.enum(["open", "resolved", "dismissed"]).default("open"),
  targetType: z.enum(["user", "mark", "comment", "media"]).optional(),
});
const handleReportSchema = z
  .object({
    action: z.enum(["resolve", "dismiss"]),
    note: z.string().trim().max(500).optional(),
    enforcement: z.enum(["none", "hide_content", "suspend_user", "ban_user"]).default("none"),
  })
  .strict();

const marksQuerySchema = pageQuerySchema.extend({
  moderation: z.enum(["ok", "hidden", "removed"]).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  owner: z.string().regex(/^[A-Za-z0-9_]{3,30}$/).optional(),
});
const moderateSchema = z.object({ status: z.enum(["ok", "hidden", "removed"]), reason }).strict();

const huntsQuerySchema = pageQuerySchema.extend({
  moderation: z.enum(["ok", "hidden", "removed"]).optional(),
  status: z.enum(["draft", "active", "ended"]).optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

const helpQuerySchema = z.object({
  status: z.enum(["open", "acknowledged", "resolved", "cancelled"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const auditQuerySchema = z.object({
  actor: z.string().regex(/^[A-Za-z0-9_]{3,30}$/).optional(),
  action: z.string().trim().min(2).max(60).optional(),
  targetType: z.string().trim().min(2).max(40).optional(),
  targetId: z.string().trim().min(2).max(80).optional(),
  before: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const aiSettingsSchema = z
  .object({ enabled: z.boolean(), dailyLimitPerUser: z.number().int().min(0).max(1000) })
  .strict();
const announcementSchema = z
  .object({
    active: z.boolean(),
    message: z.string().trim().max(300).default(""),
    level: z.enum(["info", "warning", "critical"]).default("info"),
  })
  .strict()
  .refine((b) => !b.active || b.message.length > 0, "An active announcement needs a message.");

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

interface TargetUser {
  id: string;
  username: string;
  status: string;
  role_id: number;
  role_name: string;
  rank: number;
  is_admin: boolean;
  totp_enabled: boolean;
}

async function loadTarget(id: string): Promise<TargetUser> {
  const result = await query<TargetUser>(
    `SELECT u.id, u.username, u.status, u.role_id, r.name AS role_name, r.rank, r.is_admin, u.totp_enabled
       FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
    [id],
  );
  const target = result.rows[0];
  if (!target) throw new HttpError(404, "User not found.", "not_found");
  return target;
}

/** The actor must be strictly higher in rank than the target, and cannot act on themselves. */
function assertCanManage(req: Request, target: TargetUser): void {
  if (target.id === req.auth!.userId) throw new HttpError(400, "You cannot do that to your own account.", "validation_error");
  if (!canActOnRank(req.auth!.rank, target.rank)) {
    throw new HttpError(403, "You cannot manage an account of equal or higher rank.", "forbidden");
  }
}

async function hasPermission(roleId: number, code: string): Promise<boolean> {
  const result = await query(
    "SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = $1 AND p.code = $2 LIMIT 1",
    [roleId, code],
  );
  return (result.rowCount ?? 0) > 0;
}

async function requireExtraPermission(req: Request, code: string): Promise<void> {
  if (!(await hasPermission(req.auth!.roleId, code))) throw new HttpError(403, "You do not have permission to do this.", "forbidden");
}

async function revokeSessions(client: PoolClient | null, userId: string): Promise<void> {
  const sql = "UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL";
  if (client) await client.query(sql, [userId]);
  else await query(sql, [userId]);
}

async function setUserStatus(req: Request, id: string, from: string[], to: string, action: string, why: string): Promise<void> {
  const target = await loadTarget(id);
  assertCanManage(req, target);
  if (!from.includes(target.status)) throw new HttpError(409, `That account is ${target.status}, so this action does not apply.`, "invalid_state");
  await withTransaction(async (client) => {
    await client.query("UPDATE users SET status = $2 WHERE id = $1", [id, to]);
    if (to !== "active") await revokeSessions(client, id);
  });
  await recordAudit(req, { action, targetType: "user", targetId: id, metadata: { reason: why, from: target.status, to } });
}

/** Collects every Cloudinary file that belongs to the given users (marks, avatars, uploads). */
async function cloudAssetsOfUsers(userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const result = await query<{ public_id: string }>(
    `SELECT public_id FROM media_uploads WHERE owner_id = ANY($1::uuid[])
     UNION SELECT public_id FROM mark_media WHERE owner_id = ANY($1::uuid[]) AND public_id IS NOT NULL`,
    [userIds],
  );
  return result.rows.map((r) => r.public_id);
}

/* ------------------------------------------------------------------ */
/* Stats                                                                */
/* ------------------------------------------------------------------ */

adminRouter.get(
  "/stats",
  requirePermission("stats.read"),
  asyncHandler(async (_req, res) => {
    const [users, marks, engagement, hunts, safety, signups, marksPerDay, categories] = await Promise.all([
      query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE status = 'active')::int AS active,
                count(*) FILTER (WHERE status = 'suspended')::int AS suspended,
                count(*) FILTER (WHERE status = 'banned')::int AS banned,
                count(*) FILTER (WHERE status = 'deleted')::int AS deleted,
                count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS new_24h,
                count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new_7d,
                count(*) FILTER (WHERE last_login_at > now() - interval '7 days')::int AS active_7d
           FROM users`,
      ),
      query(
        `SELECT count(*) FILTER (WHERE deleted_at IS NULL)::int AS total,
                count(*) FILTER (WHERE deleted_at IS NULL AND visibility = 'public')::int AS public_count,
                count(*) FILTER (WHERE deleted_at IS NULL AND created_at > now() - interval '24 hours')::int AS new_24h,
                count(*) FILTER (WHERE moderation_status <> 'ok')::int AS moderated
           FROM marks`,
      ),
      query(
        `SELECT (SELECT count(*)::int FROM mark_comments WHERE deleted_at IS NULL) AS comments,
                (SELECT count(*)::int FROM mark_likes) AS likes,
                (SELECT count(*)::int FROM mark_reshares) AS reshares,
                (SELECT count(*)::int FROM follows WHERE status = 'accepted') AS follows`,
      ),
      query(
        `SELECT count(*) FILTER (WHERE deleted_at IS NULL)::int AS total,
                count(*) FILTER (WHERE deleted_at IS NULL AND status = 'active')::int AS active,
                (SELECT count(*)::int FROM hunt_progress WHERE found_at > now() - interval '24 hours') AS finds_24h
           FROM hunts`,
      ),
      query(
        `SELECT (SELECT count(*)::int FROM reports WHERE status = 'open') AS open_reports,
                (SELECT count(*)::int FROM help_requests WHERE status IN ('open', 'acknowledged') AND created_at > now() - interval '6 hours') AS active_help,
                (SELECT count(*)::int FROM help_requests WHERE created_at > now() - interval '24 hours') AS help_24h`,
      ),
      query(
        `SELECT to_char(d::date, 'YYYY-MM-DD') AS day, count(u.id)::int AS n
           FROM generate_series((current_date - 13)::timestamp, current_date::timestamp, interval '1 day') d
           LEFT JOIN users u ON u.created_at::date = d::date GROUP BY d ORDER BY d`,
      ),
      query(
        `SELECT to_char(d::date, 'YYYY-MM-DD') AS day, count(m.id)::int AS n
           FROM generate_series((current_date - 13)::timestamp, current_date::timestamp, interval '1 day') d
           LEFT JOIN marks m ON m.created_at::date = d::date AND m.deleted_at IS NULL GROUP BY d ORDER BY d`,
      ),
      query(`SELECT category, count(*)::int AS n FROM marks WHERE deleted_at IS NULL GROUP BY category ORDER BY n DESC`),
    ]);
    const u = users.rows[0]!;
    const m = marks.rows[0]!;
    const e = engagement.rows[0]!;
    const h = hunts.rows[0]!;
    const s = safety.rows[0]!;
    res.json({
      users: { total: u.total, active: u.active, suspended: u.suspended, banned: u.banned, deleted: u.deleted, new24h: u.new_24h, new7d: u.new_7d, active7d: u.active_7d },
      marks: { total: m.total, public: m.public_count, new24h: m.new_24h, moderated: m.moderated },
      engagement: { comments: e.comments, likes: e.likes, reshares: e.reshares, follows: e.follows },
      hunts: { total: h.total, active: h.active, finds24h: h.finds_24h },
      safety: { openReports: s.open_reports, activeHelpAlerts: s.active_help, helpAlerts24h: s.help_24h },
      charts: { signupsPerDay: signups.rows, marksPerDay: marksPerDay.rows, marksByCategory: categories.rows },
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Users and roles                                                      */
/* ------------------------------------------------------------------ */

adminRouter.get(
  "/users",
  requirePermission("users.read"),
  validate(usersQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const qy = getQuery<z.infer<typeof usersQuerySchema>>(req);
    const params: unknown[] = [];
    const where: string[] = ["TRUE"];
    if (qy.q) {
      params.push(`%${escapeLike(qy.q)}%`);
      where.push(`(u.username::text ILIKE $${params.length} ESCAPE '!' OR u.email::text ILIKE $${params.length} ESCAPE '!' OR u.display_name ILIKE $${params.length} ESCAPE '!')`);
    }
    if (qy.status) {
      params.push(qy.status);
      where.push(`u.status = $${params.length}`);
    }
    if (qy.role) {
      params.push(qy.role);
      where.push(`r.name = $${params.length}`);
    }
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "u.created_at", "u.id");
    params.push(qy.limit + 1);

    const result = await query<{
      id: string;
      username: string;
      email: string;
      display_name: string;
      status: string;
      role_name: string;
      rank: number;
      created_at: Date;
      last_login_at: Date | null;
      email_verified: boolean;
      totp_enabled: boolean;
      marks: number;
      cursor_t: string;
    }>(
      `SELECT u.id, u.username, u.email, u.display_name, u.status, r.name AS role_name, r.rank, u.created_at, u.last_login_at,
              (u.email_verified_at IS NOT NULL) AS email_verified, u.totp_enabled, u.created_at::text AS cursor_t,
              (SELECT count(*)::int FROM marks m WHERE m.owner_id = u.id AND m.deleted_at IS NULL) AS marks
         FROM users u JOIN roles r ON r.id = u.role_id
        WHERE ${where.join(" AND ")} ${cursorSql}
        ORDER BY u.created_at DESC, u.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    const myRank = req.auth!.rank;
    res.json({
      items: page.items.map((u) => ({
        id: u.id,
        username: u.username,
        email: u.email,
        displayName: u.display_name,
        status: u.status,
        role: u.role_name,
        rank: u.rank,
        createdAt: u.created_at,
        lastLoginAt: u.last_login_at,
        emailVerified: u.email_verified,
        twoFactorEnabled: u.totp_enabled,
        marks: u.marks,
        canManage: u.id !== req.auth!.userId && canActOnRank(myRank, u.rank),
      })),
      nextCursor: page.nextCursor,
    });
  }),
);

adminRouter.get(
  "/users/:id",
  requirePermission("users.read"),
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const detail = await query(
      `SELECT u.id, u.username, u.email, u.display_name, u.status, u.created_at, u.last_login_at, u.email_verified_at, u.totp_enabled,
              u.follow_policy, u.deleted_at, r.name AS role_name, r.rank, r.is_admin,
              (SELECT count(*)::int FROM marks m WHERE m.owner_id = u.id AND m.deleted_at IS NULL) AS marks,
              (SELECT count(*)::int FROM marks m WHERE m.owner_id = u.id AND m.deleted_at IS NULL AND m.visibility = 'public') AS public_marks,
              (SELECT count(*)::int FROM mark_comments c WHERE c.author_id = u.id AND c.deleted_at IS NULL) AS comments,
              (SELECT count(*)::int FROM hunts h WHERE h.owner_id = u.id AND h.deleted_at IS NULL) AS hunts,
              (SELECT count(*)::int FROM follows f WHERE f.followee_id = u.id AND f.status = 'accepted') AS followers,
              (SELECT count(*)::int FROM follows f WHERE f.follower_id = u.id AND f.status = 'accepted') AS following,
              (SELECT count(*)::int FROM reports rp WHERE rp.target_type = 'user' AND rp.target_id = u.id AND rp.status = 'open') AS open_reports_against,
              (SELECT count(*)::int FROM reports rp WHERE rp.reporter_id = u.id) AS reports_filed,
              (SELECT count(DISTINCT t.family_id)::int FROM refresh_tokens t WHERE t.user_id = u.id AND t.revoked_at IS NULL AND t.expires_at > now()) AS active_sessions
         FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
      [id],
    );
    const u = detail.rows[0];
    if (!u) throw new HttpError(404, "User not found.", "not_found");
    const history = await query(
      `SELECT a.action, a.actor_role, a.metadata, a.created_at, au.username AS actor_username
         FROM audit_logs a LEFT JOIN users au ON au.id = a.actor_id
        WHERE a.target_type = 'user' AND a.target_id = $1::text ORDER BY a.id DESC LIMIT 15`,
      [id],
    );
    res.json({
      user: {
        id: u.id,
        username: u.username,
        email: u.email,
        displayName: u.display_name,
        status: u.status,
        role: u.role_name,
        rank: u.rank,
        isAdmin: u.is_admin,
        createdAt: u.created_at,
        lastLoginAt: u.last_login_at,
        deletedAt: u.deleted_at,
        emailVerified: u.email_verified_at !== null,
        twoFactorEnabled: u.totp_enabled,
        followPolicy: u.follow_policy,
        counts: {
          marks: u.marks,
          publicMarks: u.public_marks,
          comments: u.comments,
          hunts: u.hunts,
          followers: u.followers,
          following: u.following,
          openReportsAgainst: u.open_reports_against,
          reportsFiled: u.reports_filed,
          activeSessions: u.active_sessions,
        },
        canManage: u.id !== req.auth!.userId && canActOnRank(req.auth!.rank, u.rank),
      },
      history: history.rows.map((h) => ({ action: h.action, by: h.actor_username, role: h.actor_role, details: h.metadata, at: h.created_at })),
    });
  }),
);

adminRouter.get(
  "/admins",
  requirePermission("users.read"),
  asyncHandler(async (_req, res) => {
    const result = await query(
      `SELECT u.id, u.username, u.display_name, u.status, u.last_login_at, u.totp_enabled, r.name AS role_name, r.rank
         FROM users u JOIN roles r ON r.id = u.role_id WHERE r.is_admin = TRUE ORDER BY r.rank DESC, u.username LIMIT 200`,
    );
    res.json({
      items: result.rows.map((a) => ({
        id: a.id,
        username: a.username,
        displayName: a.display_name,
        status: a.status,
        role: a.role_name,
        rank: a.rank,
        lastLoginAt: a.last_login_at,
        twoFactorEnabled: a.totp_enabled,
      })),
    });
  }),
);

adminRouter.get(
  "/roles",
  asyncHandler(async (req, res) => {
    const result = await query<{ id: number; name: string; rank: number; is_admin: boolean; description: string | null; permissions: string[] }>(
      `SELECT r.id, r.name, r.rank, r.is_admin, r.description,
              COALESCE(array_agg(p.code ORDER BY p.code) FILTER (WHERE p.code IS NOT NULL), '{}') AS permissions
         FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id LEFT JOIN permissions p ON p.id = rp.permission_id
        GROUP BY r.id ORDER BY r.rank`,
    );
    res.json({
      items: result.rows.map((r) => ({
        name: r.name,
        rank: r.rank,
        isAdmin: r.is_admin,
        description: r.description,
        permissions: r.permissions,
        assignableByYou: r.rank < req.auth!.rank,
      })),
    });
  }),
);

adminRouter.post(
  "/users/:id/suspend",
  requirePermission("users.suspend"),
  validate(idParams, "params"),
  validate(reasonSchema),
  asyncHandler(async (req, res) => {
    await setUserStatus(req, getParams<z.infer<typeof idParams>>(req).id, ["active"], "suspended", "admin.user_suspended", (req.body as z.infer<typeof reasonSchema>).reason);
    res.status(204).end();
  }),
);

adminRouter.post(
  "/users/:id/unsuspend",
  requirePermission("users.suspend"),
  validate(idParams, "params"),
  validate(reasonSchema),
  asyncHandler(async (req, res) => {
    await setUserStatus(req, getParams<z.infer<typeof idParams>>(req).id, ["suspended"], "active", "admin.user_unsuspended", (req.body as z.infer<typeof reasonSchema>).reason);
    res.status(204).end();
  }),
);

adminRouter.post(
  "/users/:id/ban",
  requirePermission("users.ban"),
  validate(idParams, "params"),
  validate(reasonSchema),
  asyncHandler(async (req, res) => {
    await setUserStatus(req, getParams<z.infer<typeof idParams>>(req).id, ["active", "suspended"], "banned", "admin.user_banned", (req.body as z.infer<typeof reasonSchema>).reason);
    res.status(204).end();
  }),
);

adminRouter.post(
  "/users/:id/unban",
  requirePermission("users.ban"),
  validate(idParams, "params"),
  validate(reasonSchema),
  asyncHandler(async (req, res) => {
    await setUserStatus(req, getParams<z.infer<typeof idParams>>(req).id, ["banned"], "active", "admin.user_unbanned", (req.body as z.infer<typeof reasonSchema>).reason);
    res.status(204).end();
  }),
);

adminRouter.post(
  "/users/:id/force-logout",
  requirePermission("users.force_logout"),
  validate(idParams, "params"),
  validate(reasonSchema),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const target = await loadTarget(id);
    assertCanManage(req, target);
    await revokeSessions(null, id);
    await recordAudit(req, { action: "admin.user_force_logout", targetType: "user", targetId: id, metadata: { reason: (req.body as z.infer<typeof reasonSchema>).reason } });
    res.status(204).end();
  }),
);

adminRouter.post(
  "/users/:id/restore",
  requirePermission("users.delete"),
  validate(idParams, "params"),
  validate(reasonSchema),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const target = await loadTarget(id);
    assertCanManage(req, target);
    const result = await query(
      "UPDATE users SET status = 'active', deleted_at = NULL, deletion_requested_at = NULL WHERE id = $1 AND status = 'deleted' AND deleted_at > now() - interval '30 days'",
      [id],
    );
    if (!result.rowCount) throw new HttpError(409, "Only accounts deleted within the last 30 days can be restored.", "invalid_state");
    await recordAudit(req, { action: "admin.user_restored", targetType: "user", targetId: id, metadata: { reason: (req.body as z.infer<typeof reasonSchema>).reason } });
    res.status(204).end();
  }),
);

adminRouter.post(
  "/users/:id/erase",
  requirePermission("users.delete"),
  validate(idParams, "params"),
  validate(eraseSchema),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof eraseSchema>;
    const target = await loadTarget(id);
    assertCanManage(req, target);
    const assets = await cloudAssetsOfUsers([id]);
    await query("DELETE FROM users WHERE id = $1", [id]);
    void destroyCloudinaryAssets(assets);
    await recordAudit(req, { action: "admin.user_erased", targetType: "user", targetId: id, metadata: { reason: b.reason, username: target.username } });
    res.status(204).end();
  }),
);

adminRouter.post(
  "/users/:id/role",
  requirePermission("roles.assign"),
  validate(idParams, "params"),
  validate(roleChangeSchema),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof roleChangeSchema>;
    const target = await loadTarget(id);
    assertCanManage(req, target);

    const role = await query<{ id: number; rank: number; is_admin: boolean }>("SELECT id, rank, is_admin FROM roles WHERE name = $1", [b.role]);
    const next = role.rows[0];
    if (!next) throw new HttpError(404, "Role not found.", "not_found");
    if (!canActOnRank(req.auth!.rank, next.rank)) throw new HttpError(403, "You can only assign roles below your own rank.", "forbidden");
    if (target.role_name === b.role) throw new HttpError(409, "The user already has that role.", "invalid_state");
    if (target.status !== "active") throw new HttpError(409, "Only active accounts can change role.", "invalid_state");

    await withTransaction(async (client) => {
      await client.query("UPDATE users SET role_id = $2 WHERE id = $1", [id, next.id]);
      await revokeSessions(client, id); // They must sign in again (and pass 2FA if the new role requires it).
    });
    await recordAudit(req, {
      action: "admin.role_changed",
      targetType: "user",
      targetId: id,
      metadata: { from: target.role_name, to: b.role, reason: b.reason },
    });
    await notifyUser(id, { type: "account.role_changed", title: "Your role changed", body: `Your role is now: ${b.role}. Please sign in again.`, push: false });
    res.json({
      ok: true,
      twoFactorSetupRequired: next.is_admin && env.ADMIN_REQUIRE_2FA && !target.totp_enabled,
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Reports                                                              */
/* ------------------------------------------------------------------ */

const REPORT_SELECT = `SELECT rp.id, rp.target_type, rp.target_id, rp.reason, rp.status, rp.created_at, rp.created_at::text AS cursor_t,
  rp.handled_at, ru.username AS reporter_username, hu.username AS handled_by_username,
  CASE rp.target_type
    WHEN 'user' THEN (SELECT username::text FROM users WHERE id = rp.target_id)
    WHEN 'mark' THEN (SELECT title FROM marks WHERE id = rp.target_id)
    WHEN 'comment' THEN (SELECT left(body, 160) FROM mark_comments WHERE id = rp.target_id)
    WHEN 'media' THEN (SELECT url FROM mark_media WHERE id = rp.target_id)
  END AS target_preview,
  (SELECT count(*)::int FROM reports r2 WHERE r2.target_type = rp.target_type AND r2.target_id = rp.target_id AND r2.status = 'open') AS open_for_target
  FROM reports rp JOIN users ru ON ru.id = rp.reporter_id LEFT JOIN users hu ON hu.id = rp.handled_by`;

interface ReportListRow {
  id: string;
  target_type: string;
  target_id: string;
  reason: string;
  status: string;
  created_at: Date;
  cursor_t: string;
  handled_at: Date | null;
  reporter_username: string;
  handled_by_username: string | null;
  target_preview: string | null;
  open_for_target: number;
}

const toReport = (r: ReportListRow) => ({
  id: r.id,
  targetType: r.target_type,
  targetId: r.target_id,
  targetPreview: r.target_preview,
  reason: r.reason,
  status: r.status,
  reporter: r.reporter_username,
  handledBy: r.handled_by_username,
  handledAt: r.handled_at,
  openReportsForTarget: r.open_for_target,
  createdAt: r.created_at,
});

adminRouter.get(
  "/reports",
  requirePermission("reports.read"),
  validate(reportsQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const qy = getQuery<z.infer<typeof reportsQuerySchema>>(req);
    const params: unknown[] = [qy.status];
    const where = ["rp.status = $1"];
    if (qy.targetType) {
      params.push(qy.targetType);
      where.push(`rp.target_type = $${params.length}`);
    }
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "rp.created_at", "rp.id");
    params.push(qy.limit + 1);
    const result = await query<ReportListRow>(
      `${REPORT_SELECT} WHERE ${where.join(" AND ")} ${cursorSql} ORDER BY rp.created_at DESC, rp.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({ items: page.items.map(toReport), nextCursor: page.nextCursor });
  }),
);

adminRouter.get(
  "/reports/:id",
  requirePermission("reports.read"),
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const result = await query<ReportListRow>(`${REPORT_SELECT} WHERE rp.id = $1`, [id]);
    const row = result.rows[0];
    if (!row) throw new HttpError(404, "Report not found.", "not_found");
    const others = await query(
      `SELECT rp.id, rp.reason, rp.created_at, ru.username AS reporter FROM reports rp JOIN users ru ON ru.id = rp.reporter_id
        WHERE rp.target_type = $1 AND rp.target_id = $2 AND rp.id <> $3 ORDER BY rp.created_at DESC LIMIT 20`,
      [row.target_type, row.target_id, id],
    );
    res.json({ report: toReport(row), otherReportsForTarget: others.rows });
  }),
);

async function findOffender(type: string, targetId: string): Promise<string | null> {
  const sqlByType: Record<string, string> = {
    user: "SELECT id AS uid FROM users WHERE id = $1",
    mark: "SELECT owner_id AS uid FROM marks WHERE id = $1",
    comment: "SELECT author_id AS uid FROM mark_comments WHERE id = $1",
    media: "SELECT owner_id AS uid FROM mark_media WHERE id = $1",
  };
  const sql = sqlByType[type];
  if (!sql) return null;
  const result = await query<{ uid: string }>(sql, [targetId]);
  return result.rows[0]?.uid ?? null;
}

async function removeComment(client: PoolClient | null, commentId: string): Promise<string | null> {
  const run = <T extends object>(sql: string, params: unknown[]) => (client ? client.query<T>(sql, params) : query<T>(sql, params));
  const found = await run<{ mark_id: string; author_id: string }>(
    "UPDATE mark_comments SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING mark_id, author_id",
    [commentId],
  );
  const row = found.rows[0];
  if (!row) return null;
  await run("UPDATE marks SET comment_count = GREATEST(comment_count - 1, 0) WHERE id = $1", [row.mark_id]);
  return row.author_id;
}

adminRouter.post(
  "/reports/:id/handle",
  requirePermission("reports.handle"),
  validate(idParams, "params"),
  validate(handleReportSchema),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof handleReportSchema>;

    const found = await query<{ target_type: string; target_id: string; status: string }>("SELECT target_type, target_id, status FROM reports WHERE id = $1", [id]);
    const report = found.rows[0];
    if (!report) throw new HttpError(404, "Report not found.", "not_found");
    if (report.status !== "open") throw new HttpError(409, "This report was already handled.", "invalid_state");

    if (b.action === "dismiss" && b.enforcement !== "none") {
      throw new HttpError(400, "A dismissed report cannot include enforcement.", "validation_error");
    }

    let notifyOffender: string | null = null;
    let suspendTarget: TargetUser | null = null;
    let nextStatus: "suspended" | "banned" | null = null;

    if (b.enforcement === "hide_content") {
      await requireExtraPermission(req, "content.moderate");
      if (report.target_type === "user") throw new HttpError(400, "Choose suspend or ban for a user report.", "validation_error");
    } else if (b.enforcement === "suspend_user" || b.enforcement === "ban_user") {
      await requireExtraPermission(req, b.enforcement === "ban_user" ? "users.ban" : "users.suspend");
      const offenderId = await findOffender(report.target_type, report.target_id);
      if (!offenderId) throw new HttpError(404, "The reported content or person no longer exists.", "not_found");
      suspendTarget = await loadTarget(offenderId);
      assertCanManage(req, suspendTarget);
      nextStatus = b.enforcement === "ban_user" ? "banned" : "suspended";
    }

    await withTransaction(async (client) => {
      if (b.enforcement === "hide_content") {
        if (report.target_type === "mark") {
          const r = await client.query<{ owner_id: string }>("UPDATE marks SET moderation_status = 'hidden' WHERE id = $1 RETURNING owner_id", [report.target_id]);
          notifyOffender = r.rows[0]?.owner_id ?? null;
        } else if (report.target_type === "comment") {
          notifyOffender = await removeComment(client, report.target_id);
        } else if (report.target_type === "media") {
          const r = await client.query<{ owner_id: string }>("DELETE FROM mark_media WHERE id = $1 RETURNING owner_id", [report.target_id]);
          notifyOffender = r.rows[0]?.owner_id ?? null;
        }
      }
      if (suspendTarget && nextStatus && ["active", "suspended"].includes(suspendTarget.status)) {
        await client.query("UPDATE users SET status = $2 WHERE id = $1", [suspendTarget.id, nextStatus]);
        await revokeSessions(client, suspendTarget.id);
      }
      // Closing the report also closes every other open report about the same thing.
      await client.query(
        `UPDATE reports SET status = $3, handled_by = $4, handled_at = now()
          WHERE target_type = $1 AND target_id = $2 AND status = 'open'`,
        [report.target_type, report.target_id, b.action === "resolve" ? "resolved" : "dismissed", req.auth!.userId],
      );
    });

    await recordAudit(req, {
      action: "admin.report_handled",
      targetType: "report",
      targetId: id,
      metadata: { action: b.action, enforcement: b.enforcement, note: b.note ? sanitizeUserText(b.note, 500) : null, subject: `${report.target_type}:${report.target_id}` },
    });
    if (notifyOffender) {
      await notifyUser(notifyOffender, {
        type: "moderation.content_removed",
        title: "Content hidden",
        body: "A moderator hid or removed one of your items because it broke the community rules.",
        push: false,
      });
    }
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Content moderation: marks, comments, hunts                           */
/* ------------------------------------------------------------------ */

adminRouter.get(
  "/marks",
  requirePermission("content.moderate"),
  validate(marksQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const qy = getQuery<z.infer<typeof marksQuerySchema>>(req);
    const params: unknown[] = [];
    const where: string[] = ["TRUE"];
    if (qy.moderation) {
      params.push(qy.moderation);
      where.push(`m.moderation_status = $${params.length}`);
    }
    if (qy.owner) {
      params.push(qy.owner);
      where.push(`o.username = $${params.length}`);
    }
    if (qy.q) {
      params.push(`%${escapeLike(qy.q)}%`);
      where.push(`(m.title ILIKE $${params.length} ESCAPE '!' OR m.description ILIKE $${params.length} ESCAPE '!')`);
    }
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "m.created_at", "m.id");
    params.push(qy.limit + 1);
    const result = await query<{
      id: string;
      title: string;
      snippet: string | null;
      visibility: string;
      moderation_status: string;
      owner_username: string;
      like_count: number;
      comment_count: number;
      created_at: Date;
      deleted_at: Date | null;
      cursor_t: string;
    }>(
      `SELECT m.id, m.title, left(m.description, 200) AS snippet, m.visibility, m.moderation_status, o.username AS owner_username,
              m.like_count, m.comment_count, m.created_at, m.deleted_at, m.created_at::text AS cursor_t
         FROM marks m JOIN users o ON o.id = m.owner_id
        WHERE ${where.join(" AND ")} ${cursorSql} ORDER BY m.created_at DESC, m.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({
      items: page.items.map((m) => ({
        id: m.id,
        title: m.title,
        snippet: m.snippet,
        visibility: m.visibility,
        moderation: m.moderation_status,
        owner: m.owner_username,
        likes: m.like_count,
        comments: m.comment_count,
        createdAt: m.created_at,
        inTrash: m.deleted_at !== null,
      })),
      nextCursor: page.nextCursor,
    });
  }),
);

adminRouter.post(
  "/marks/:id/moderate",
  requirePermission("content.moderate"),
  validate(idParams, "params"),
  validate(moderateSchema),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof moderateSchema>;
    const result = await query<{ owner_id: string; title: string }>(
      "UPDATE marks SET moderation_status = $2 WHERE id = $1 RETURNING owner_id, title",
      [id, b.status],
    );
    const row = result.rows[0];
    if (!row) throw new HttpError(404, "Mark not found.", "not_found");
    await recordAudit(req, { action: "admin.mark_moderated", targetType: "mark", targetId: id, metadata: { status: b.status, reason: b.reason } });
    if (b.status !== "ok") {
      await notifyUser(row.owner_id, {
        type: "moderation.mark",
        title: b.status === "hidden" ? "Your mark was hidden" : "Your mark was removed",
        body: `"${row.title.slice(0, 60)}" breaks the community rules: ${sanitizeUserText(b.reason, 200)}`,
        data: { markId: id },
        push: false,
      });
    }
    res.json({ ok: true });
  }),
);

adminRouter.post(
  "/comments/:id/remove",
  requirePermission("content.moderate"),
  validate(idParams, "params"),
  validate(reasonSchema),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const author = await removeComment(null, id);
    if (!author) throw new HttpError(404, "Comment not found.", "not_found");
    await recordAudit(req, { action: "admin.comment_removed", targetType: "comment", targetId: id, metadata: { reason: (req.body as z.infer<typeof reasonSchema>).reason } });
    await notifyUser(author, {
      type: "moderation.comment",
      title: "Your comment was removed",
      body: "A moderator removed one of your comments because it broke the community rules.",
      push: false,
    });
    res.status(204).end();
  }),
);

adminRouter.get(
  "/hunts",
  requirePermission("hunts.manage"),
  validate(huntsQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const qy = getQuery<z.infer<typeof huntsQuerySchema>>(req);
    const params: unknown[] = [];
    const where: string[] = ["h.deleted_at IS NULL"];
    if (qy.moderation) {
      params.push(qy.moderation);
      where.push(`h.moderation_status = $${params.length}`);
    }
    if (qy.status) {
      params.push(qy.status);
      where.push(`h.status = $${params.length}`);
    }
    if (qy.q) {
      params.push(`%${escapeLike(qy.q)}%`);
      where.push(`h.title ILIKE $${params.length} ESCAPE '!'`);
    }
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "h.created_at", "h.id");
    params.push(qy.limit + 1);
    const result = await query<{
      id: string;
      title: string;
      visibility: string;
      status: string;
      moderation_status: string;
      owner_username: string;
      players: number;
      checkpoints: number;
      created_at: Date;
      cursor_t: string;
    }>(
      `SELECT h.id, h.title, h.visibility, h.status, h.moderation_status, ou.username AS owner_username, h.created_at, h.created_at::text AS cursor_t,
              (SELECT count(*)::int FROM hunt_members x WHERE x.hunt_id = h.id AND x.status = 'active' AND x.role <> 'owner') AS players,
              (SELECT count(*)::int FROM hunt_checkpoints c WHERE c.hunt_id = h.id) AS checkpoints
         FROM hunts h JOIN users ou ON ou.id = h.owner_id
        WHERE ${where.join(" AND ")} ${cursorSql} ORDER BY h.created_at DESC, h.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({
      items: page.items.map((h) => ({
        id: h.id,
        title: h.title,
        visibility: h.visibility,
        status: h.status,
        moderation: h.moderation_status,
        owner: h.owner_username,
        players: h.players,
        checkpoints: h.checkpoints,
        createdAt: h.created_at,
      })),
      nextCursor: page.nextCursor,
    });
  }),
);

adminRouter.post(
  "/hunts/:id/moderate",
  requirePermission("hunts.manage"),
  validate(idParams, "params"),
  validate(moderateSchema),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof moderateSchema>;
    const result = await query<{ owner_id: string; title: string }>(
      `UPDATE hunts SET moderation_status = $2, status = CASE WHEN $2 <> 'ok' AND status = 'active' THEN 'ended' ELSE status END
        WHERE id = $1 AND deleted_at IS NULL RETURNING owner_id, title`,
      [id, b.status],
    );
    const row = result.rows[0];
    if (!row) throw new HttpError(404, "Hunt not found.", "not_found");
    await recordAudit(req, { action: "admin.hunt_moderated", targetType: "hunt", targetId: id, metadata: { status: b.status, reason: b.reason } });
    if (b.status !== "ok") {
      await notifyUser(row.owner_id, {
        type: "moderation.hunt",
        title: "Your hunt was taken down",
        body: `"${row.title.slice(0, 60)}" breaks the community rules: ${sanitizeUserText(b.reason, 200)}`,
        data: { huntId: id },
        push: false,
      });
    }
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Help alert review                                                    */
/* ------------------------------------------------------------------ */

adminRouter.get(
  "/help/requests",
  requirePermission("help.view"),
  validate(helpQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const qy = getQuery<z.infer<typeof helpQuerySchema>>(req);
    const params: unknown[] = [];
    let statusSql = "";
    if (qy.status) {
      params.push(qy.status);
      statusSql = `WHERE r.status = $${params.length}`;
    }
    params.push(qy.limit);
    const result = await query(
      `SELECT r.id, r.kind, r.status, r.created_at, r.resolved_at, r.notified_contacts, r.notified_helpers, ru.username AS requester,
              round(ST_Y(r.location::geometry)::numeric, 2)::float8 AS approx_lat, round(ST_X(r.location::geometry)::numeric, 2)::float8 AS approx_lng,
              (SELECT count(*)::int FROM help_responses x WHERE x.request_id = r.id) AS responses
         FROM help_requests r JOIN users ru ON ru.id = r.requester_id ${statusSql} ORDER BY r.created_at DESC LIMIT $${params.length}`,
      params,
    );
    res.json({
      items: result.rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        status: r.status,
        requester: r.requester,
        notifiedContacts: r.notified_contacts,
        notifiedHelpers: r.notified_helpers,
        responses: r.responses,
        approximateLocation: { lat: r.approx_lat, lng: r.approx_lng },
        createdAt: r.created_at,
        resolvedAt: r.resolved_at,
      })),
    });
  }),
);

adminRouter.get(
  "/help/requests/:id",
  requirePermission("help.view"),
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const result = await query(
      `SELECT r.id, r.kind, r.message, r.status, r.created_at, r.resolved_at, r.hunt_id, r.notified_contacts, r.notified_helpers,
              ru.username AS requester, ST_Y(r.location::geometry) AS lat, ST_X(r.location::geometry) AS lng, r.accuracy_m
         FROM help_requests r JOIN users ru ON ru.id = r.requester_id WHERE r.id = $1`,
      [id],
    );
    const r = result.rows[0];
    if (!r) throw new HttpError(404, "Alert not found.", "not_found");
    const responses = await query(
      `SELECT u.username, hr.message, hr.eta_minutes, hr.accepted_at, hr.created_at FROM help_responses hr JOIN users u ON u.id = hr.responder_id
        WHERE hr.request_id = $1 ORDER BY hr.created_at`,
      [id],
    );
    // Seeing the exact position of a person in need is sensitive: it is always recorded.
    await recordAudit(req, { action: "admin.help_viewed", targetType: "help_request", targetId: id });
    res.json({
      request: {
        id: r.id,
        kind: r.kind,
        message: r.message,
        status: r.status,
        requester: r.requester,
        huntId: r.hunt_id,
        notifiedContacts: r.notified_contacts,
        notifiedHelpers: r.notified_helpers,
        location: { lat: roundCoord(r.lat), lng: roundCoord(r.lng) },
        accuracyM: r.accuracy_m,
        createdAt: r.created_at,
        resolvedAt: r.resolved_at,
      },
      responses: responses.rows.map((x) => ({ username: x.username, message: x.message, etaMinutes: x.eta_minutes, accepted: x.accepted_at !== null, at: x.created_at })),
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Audit log                                                            */
/* ------------------------------------------------------------------ */

adminRouter.get(
  "/audit",
  requirePermission("audit.read"),
  validate(auditQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const qy = getQuery<z.infer<typeof auditQuerySchema>>(req);
    const params: unknown[] = [];
    const where: string[] = ["TRUE"];
    if (qy.actor) {
      params.push(qy.actor);
      where.push(`au.username = $${params.length}`);
    }
    if (qy.action) {
      params.push(`${escapeLike(qy.action)}%`);
      where.push(`a.action ILIKE $${params.length} ESCAPE '!'`);
    }
    if (qy.targetType) {
      params.push(qy.targetType);
      where.push(`a.target_type = $${params.length}`);
    }
    if (qy.targetId) {
      params.push(qy.targetId);
      where.push(`a.target_id = $${params.length}`);
    }
    if (qy.before) {
      params.push(qy.before);
      where.push(`a.id < $${params.length}::bigint`);
    }
    params.push(qy.limit);
    const result = await query<{
      id: string;
      action: string;
      actor_role: string | null;
      actor_username: string | null;
      target_type: string | null;
      target_id: string | null;
      metadata: Record<string, unknown>;
      ip: string | null;
      request_id: string | null;
      created_at: Date;
    }>(
      `SELECT a.id::text AS id, a.action, a.actor_role, au.username AS actor_username, a.target_type, a.target_id, a.metadata,
              host(a.ip) AS ip, a.request_id, a.created_at
         FROM audit_logs a LEFT JOIN users au ON au.id = a.actor_id
        WHERE ${where.join(" AND ")} ORDER BY a.id DESC LIMIT $${params.length}`,
      params,
    );
    res.json({
      items: result.rows.map((a) => ({
        id: a.id,
        action: a.action,
        actor: a.actor_username,
        actorRole: a.actor_role,
        targetType: a.target_type,
        targetId: a.target_id,
        details: a.metadata,
        ip: a.ip,
        requestId: a.request_id,
        at: a.created_at,
      })),
      nextBefore: result.rows.length === qy.limit ? result.rows[result.rows.length - 1]!.id : null,
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Settings and maintenance                                             */
/* ------------------------------------------------------------------ */

adminRouter.get(
  "/settings",
  requirePermission("settings.manage"),
  asyncHandler(async (_req, res) => {
    const result = await query("SELECT key, value, updated_at FROM app_settings ORDER BY key");
    res.json({ items: result.rows.map((s) => ({ key: s.key, value: s.value, updatedAt: s.updated_at })) });
  }),
);

adminRouter.get(
  "/settings/ai",
  requirePermission("ai.configure"),
  asyncHandler(async (_req, res) => {
    res.json({ settings: await getAiSettings(), keyConfigured: aiConfigured, model: env.ANTHROPIC_MODEL });
  }),
);

adminRouter.put(
  "/settings/ai",
  requirePermission("ai.configure"),
  validate(aiSettingsSchema),
  asyncHandler(async (req, res) => {
    const b = req.body as z.infer<typeof aiSettingsSchema>;
    await query(
      `INSERT INTO app_settings (key, value, updated_by) VALUES ('ai', $1::jsonb, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(b), req.auth!.userId],
    );
    invalidateAiSettingsCache();
    await recordAudit(req, { action: "admin.settings_ai_changed", targetType: "setting", targetId: "ai", metadata: { ...b } });
    res.json({ settings: b });
  }),
);

adminRouter.put(
  "/settings/announcement",
  requirePermission("settings.manage"),
  validate(announcementSchema),
  asyncHandler(async (req, res) => {
    const b = req.body as z.infer<typeof announcementSchema>;
    const value = { active: b.active, message: sanitizeUserText(b.message, 300), level: b.level };
    await query(
      `INSERT INTO app_settings (key, value, updated_by) VALUES ('announcement', $1::jsonb, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(value), req.auth!.userId],
    );
    await recordAudit(req, { action: "admin.announcement_changed", targetType: "setting", targetId: "announcement", metadata: { active: b.active, level: b.level } });
    res.json({ announcement: value });
  }),
);

adminRouter.post(
  "/maintenance/run",
  requirePermission("system.manage"),
  asyncHandler(async (req, res) => {
    const report = await runMaintenance();
    await recordAudit(req, { action: "admin.maintenance_run", metadata: { ...report } });
    res.json({ report });
  }),
);

/* ------------------------------------------------------------------ */
/* Public meta (no sign-in)                                             */
/* ------------------------------------------------------------------ */

publicMetaRouter.get(
  "/announcement",
  asyncHandler(async (_req, res) => {
    const result = await query<{ value: { active?: boolean; message?: string; level?: string } }>("SELECT value FROM app_settings WHERE key = 'announcement'");
    const v = result.rows[0]?.value;
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json({ active: v?.active === true && Boolean(v.message), message: v?.message ?? null, level: v?.level ?? "info" });
  }),
);

publicMetaRouter.get(
  "/features",
  asyncHandler(async (_req, res) => {
    const ai = await getAiSettings();
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json({
      photos: cloudinaryEnabled,
      ai: aiConfigured && ai.enabled,
      push: env.EXPO_PUSH_ENABLED,
      email: env.EMAIL_PROVIDER !== "console",
      hunts: true,
      help: true,
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Maintenance job (scheduled by server.ts, or run from the admin API)  */
/* ------------------------------------------------------------------ */

export type MaintenanceReport = Record<string, number>;

/** Runs every cleanup step independently; a failing step is logged and the rest still run. Safe to run repeatedly. */
export async function runMaintenance(): Promise<MaintenanceReport> {
  const report: MaintenanceReport = {};

  const step = async (name: string, fn: () => Promise<number>): Promise<void> => {
    try {
      report[name] = await fn();
    } catch (err) {
      report[name] = -1;
      logger.error({ err, step: name }, "Maintenance step failed");
    }
  };
  const count = async (sql: string, params: unknown[] = []): Promise<number> => (await query(sql, params)).rowCount ?? 0;

  await step("expiredSessions", () => count("DELETE FROM refresh_tokens WHERE expires_at < now() - interval '7 days'"));
  await step("usedOrExpiredEmailTokens", () =>
    count("DELETE FROM user_tokens WHERE expires_at < now() - interval '7 days' OR used_at < now() - interval '7 days'"),
  );
  await step("oldNotifications", () =>
    count("DELETE FROM notifications WHERE read_at < now() - interval '90 days' OR created_at < now() - interval '365 days'"),
  );
  await step("expiredShareLinks", () => count("DELETE FROM mark_shares WHERE expires_at < now() - interval '30 days'"));
  await step("oldAiCounters", () => count("DELETE FROM ai_usage WHERE day < current_date - 60"));
  await step("huntsEnded", () =>
    count("UPDATE hunts SET status = 'ended' WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at < now() AND deleted_at IS NULL"),
  );
  await step("staleHelpAlertsClosed", () =>
    count("UPDATE help_requests SET status = 'cancelled', resolved_at = now() WHERE status IN ('open', 'acknowledged') AND created_at < now() - interval '6 hours'"),
  );
  await step("staleHelperLocationsWiped", () =>
    count("UPDATE helper_profiles SET last_location = NULL WHERE last_location IS NOT NULL AND last_seen_at < now() - interval '2 hours'"),
  );

  await step("unusedUploadsRemoved", async () => {
    const stale = await query<{ public_id: string }>(
      `DELETE FROM media_uploads WHERE public_id IN (
         SELECT public_id FROM media_uploads WHERE attached = FALSE AND created_at < now() - interval '2 days' LIMIT 200
       ) RETURNING public_id`,
    );
    await destroyCloudinaryAssets(stale.rows.map((r) => r.public_id));
    return stale.rowCount ?? 0;
  });

  await step("trashedMarksPurged", async () => {
    const old = await query<{ id: string }>("SELECT id FROM marks WHERE deleted_at < now() - interval '30 days' LIMIT 200");
    const ids = old.rows.map((r) => r.id);
    if (ids.length === 0) return 0;
    const assets = await query<{ public_id: string }>("SELECT public_id FROM mark_media WHERE mark_id = ANY($1::uuid[]) AND public_id IS NOT NULL", [ids]);
    await query("DELETE FROM marks WHERE id = ANY($1::uuid[])", [ids]);
    await destroyCloudinaryAssets(assets.rows.map((r) => r.public_id));
    return ids.length;
  });

  await step("trashedHuntsPurged", () => count("DELETE FROM hunts WHERE deleted_at < now() - interval '30 days'"));

  await step("deletedAccountsPurged", async () => {
    const old = await query<{ id: string }>("SELECT id FROM users WHERE status = 'deleted' AND deleted_at < now() - interval '30 days' LIMIT 100");
    const ids = old.rows.map((r) => r.id);
    if (ids.length === 0) return 0;
    const assets = await cloudAssetsOfUsers(ids);
    await query("DELETE FROM users WHERE id = ANY($1::uuid[])", [ids]);
    await destroyCloudinaryAssets(assets);
    return ids.length;
  });

  logger.info({ report }, "Maintenance finished");
  return report;
}

// File: server/src/modules/admin/admin.ts
// End of file