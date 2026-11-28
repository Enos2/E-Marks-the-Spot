/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/users/users.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Everything about the PERSON: profile, privacy settings, notifications, push tokens, signed-in devices, emergency contacts,
 *   helper mode, and the data-protection tools (download my data, delete my account). Mounted at /api/v1/users.
 *
 * DETAILED EXPLANATION:
 *   PROFILE
 *     GET /me                  own full profile (email, role, settings, counts, 2FA state, unread notifications)
 *     PATCH /me                display name, bio, default visibility for new marks, follow policy (open / approve first), language
 *     GET /search?q=           find people by username or display name (blocked people never appear)
 *     GET /:username           public profile with counts and your relationship (following, follows you, requested, blocked)
 *   NOTIFICATIONS AND PUSH
 *     GET /me/notifications (paged, unreadOnly)   GET /me/notifications/unread-count   POST /me/notifications/read   DELETE /me/notifications/:id
 *     POST /me/push-tokens     register this phone for push (Expo token; max 10 devices)   DELETE /me/push-tokens   forget it (call on sign-out)
 *   SIGNED-IN DEVICES
 *     GET /me/sessions         active sign-ins (device, masked IP, last active)    DELETE /me/sessions/:familyId   sign that device out
 *   SAFETY: EMERGENCY CONTACTS AND HELPER MODE (used by the "I am lost" system in modules/help)
 *     /me/emergency-contacts   list / add / edit / delete (max 5). Phone numbers and emails are ENCRYPTED in the database.
 *                              A contact can be a phone number, an email, and/or another app user (linkedUsername) who gets an in-app alert.
 *     GET/PUT /me/helper       opt-in "nearby helper" mode: radius and whether you have first-aid training. OFF by default.
 *     POST /me/helper/location the app periodically reports a helper's position so nearby help alerts can find them. Never shown to others.
 *   DATA PROTECTION (password re-entry required)
 *     POST /me/export          download everything we hold about you as JSON (marks, trails, comments, likes, follows, contacts ...)
 *     POST /me/delete          close the account: sign out everywhere, hide all content, remove contacts/push tokens; permanently
 *                              erased after 30 days by the maintenance job (an admin can restore within that time).
 *
 * CONNECTS TO: security-core (encryptField, verifyPassword), lib/pagination, lib/notify tables, modules/help (reads contacts/helpers).
 *
 * AI NOTE: Static /me... routes stay ABOVE "/:username". Never return password_hash, totp secrets, refresh tokens or other users' email.
 *          Emergency contact numbers must stay encrypted at rest; never log them.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query, withTransaction } from "../../db/database";
import {
  HttpError,
  asyncHandler,
  authLimiter,
  recordAudit,
  requireAuth,
  validate,
  writeLimiter,
} from "../../middleware/security-middleware";
import { decryptField, encryptField, sanitizeUserText, verifyPassword } from "../../security/security-core";
import { coordinateSchema } from "../../lib/geo";
import { applyCursor, buildPage, decodeCursor, pageQuerySchema } from "../../lib/pagination";
import { VISIBILITIES } from "../../lib/mark-view";

export const usersRouter = Router();

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;

const MAX_CONTACTS = 5;
const MAX_PUSH_TOKENS = 10;
const usernameRe = /^[A-Za-z0-9_]{3,30}$/;

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const updateProfileSchema = z
  .object({
    displayName: z.string().trim().min(1).max(60).optional(),
    bio: z.string().trim().max(500).nullable().optional(),
    defaultVisibility: z.enum(VISIBILITIES).optional(),
    followPolicy: z.enum(["open", "approval"]).optional(),
    locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/, "Use a language code such as en or sw.").optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, "Nothing to update.");

const searchSchema = z.object({ q: z.string().trim().min(2).max(50) });
const usernameParams = z.object({ username: z.string().regex(usernameRe) });
const idParams = z.object({ id: z.string().uuid() });
const familyParams = z.object({ familyId: z.string().uuid() });

const notificationsQuerySchema = pageQuerySchema.extend({ unreadOnly: z.enum(["true", "false"]).default("false") });
const markReadSchema = z
  .object({ ids: z.array(z.string().uuid()).min(1).max(200).optional(), all: z.boolean().optional() })
  .strict()
  .refine((b) => b.all === true || (b.ids && b.ids.length > 0), "Send ids or all: true.");

const pushTokenSchema = z
  .object({ token: z.string().min(10).max(300), platform: z.enum(["ios", "android", "web"]) })
  .strict();
const pushTokenDeleteSchema = z.object({ token: z.string().min(10).max(300) }).strict();

const contactBase = z
  .object({
    name: z.string().trim().min(1).max(80),
    relationship: z.string().trim().max(40).optional(),
    phone: z.string().trim().regex(/^\+?[0-9]{7,15}$/, "Enter the phone number with digits only, for example +254712345678.").optional(),
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    linkedUsername: z.string().trim().regex(usernameRe).optional(),
    notifyKinds: z.array(z.enum(["lost", "directions", "medical", "safety"])).min(1).max(4).optional(),
  })
  .strict();
const createContactSchema = contactBase.refine(
  (c) => c.phone || c.email || c.linkedUsername,
  "Add a phone number, an email or an app username for this contact.",
);
const patchContactSchema = contactBase.partial();

const helperSchema = z
  .object({
    enabled: z.boolean(),
    radiusM: z.number().int().min(500).max(20_000).default(3000),
    medicalTrained: z.boolean().default(false),
  })
  .strict();

const passwordSchema = z.object({ password: z.string().min(1).max(128) }).strict();
const deleteSchema = z.object({ password: z.string().min(1).max(128), confirm: z.literal("DELETE") }).strict();

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

async function requirePassword(userId: string, password: string): Promise<void> {
  const result = await query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [userId]);
  const hash = result.rows[0]?.password_hash;
  if (!hash || !(await verifyPassword(hash, password))) {
    throw new HttpError(403, "That password is not correct.", "invalid_credentials");
  }
}

function maskIp(ip: string | null): string | null {
  if (!ip) return null;
  if (ip.includes(".")) return ip.split(".").slice(0, 3).join(".") + ".x";
  return ip.split(":").slice(0, 3).join(":") + ":...";
}

const escapeLike = (value: string): string => value.replace(/!/g, "!!").replace(/%/g, "!%").replace(/_/g, "!_");

interface ContactRow {
  id: string;
  name: string;
  relationship: string | null;
  phone_enc: string | null;
  email_enc: string | null;
  linked_user_id: string | null;
  linked_username: string | null;
  notify_kinds: string[];
  created_at: Date;
}

const CONTACT_SELECT = `SELECT c.id, c.name, c.relationship, c.phone_enc, c.email_enc, c.linked_user_id, lu.username AS linked_username,
  c.notify_kinds, c.created_at FROM emergency_contacts c LEFT JOIN users lu ON lu.id = c.linked_user_id`;

function toContact(row: ContactRow) {
  return {
    id: row.id,
    name: row.name,
    relationship: row.relationship,
    phone: row.phone_enc ? decryptField(row.phone_enc) : null,
    email: row.email_enc ? decryptField(row.email_enc) : null,
    linkedUsername: row.linked_username,
    notifyKinds: row.notify_kinds,
    createdAt: row.created_at,
  };
}

async function resolveLinkedUser(username: string, selfId: string): Promise<string> {
  const result = await query<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.username = $1 AND u.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $2 AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = $2))`,
    [username, selfId],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new HttpError(404, "No user with that username.", "not_found");
  if (id === selfId) throw new HttpError(400, "You cannot add yourself as a contact.", "validation_error");
  return id;
}

/* ------------------------------------------------------------------ */
/* Own profile                                                          */
/* ------------------------------------------------------------------ */

usersRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query(
      `SELECT u.id, u.email, u.username, u.display_name, u.avatar_url, u.bio, u.default_visibility, u.follow_policy, u.locale,
              u.email_verified_at, u.totp_enabled, u.created_at, r.name AS role_name, r.is_admin,
              (SELECT count(*)::int FROM marks m WHERE m.owner_id = u.id AND m.deleted_at IS NULL) AS marks_count,
              (SELECT count(*)::int FROM follows f WHERE f.followee_id = u.id AND f.status = 'accepted') AS followers_count,
              (SELECT count(*)::int FROM follows f WHERE f.follower_id = u.id AND f.status = 'accepted') AS following_count,
              (SELECT count(*)::int FROM notifications n WHERE n.user_id = u.id AND n.read_at IS NULL) AS unread_notifications
         FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
      [req.auth!.userId],
    );
    const u = result.rows[0];
    if (!u) throw new HttpError(401, "Authentication required.", "unauthenticated");
    res.json({
      user: {
        id: u.id,
        email: u.email,
        username: u.username,
        displayName: u.display_name,
        avatarUrl: u.avatar_url,
        bio: u.bio,
        defaultVisibility: u.default_visibility,
        followPolicy: u.follow_policy,
        locale: u.locale,
        emailVerified: u.email_verified_at !== null,
        twoFactorEnabled: u.totp_enabled,
        role: u.role_name,
        isAdmin: u.is_admin,
        createdAt: u.created_at,
        counts: {
          marks: u.marks_count,
          followers: u.followers_count,
          following: u.following_count,
          unreadNotifications: u.unread_notifications,
        },
      },
    });
  }),
);

usersRouter.patch(
  "/me",
  requireAuth,
  writeLimiter,
  validate(updateProfileSchema),
  asyncHandler(async (req, res) => {
    const b = req.body as z.infer<typeof updateProfileSchema>;
    const params: unknown[] = [req.auth!.userId];
    const sets: string[] = [];
    const add = (column: string, value: unknown): void => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (b.displayName !== undefined) add("display_name", sanitizeUserText(b.displayName, 60) || "Explorer");
    if (b.bio !== undefined) add("bio", b.bio === null ? null : sanitizeUserText(b.bio, 500));
    if (b.defaultVisibility !== undefined) add("default_visibility", b.defaultVisibility);
    if (b.followPolicy !== undefined) add("follow_policy", b.followPolicy);
    if (b.locale !== undefined) add("locale", b.locale);

    await query(`UPDATE users SET ${sets.join(", ")} WHERE id = $1`, params);
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Search                                                               */
/* ------------------------------------------------------------------ */

usersRouter.get(
  "/search",
  requireAuth,
  validate(searchSchema, "query"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { q } = getQuery<z.infer<typeof searchSchema>>(req);
    const result = await query(
      `SELECT u.id, u.username, u.display_name, u.avatar_url
         FROM users u
        WHERE u.status = 'active' AND u.id <> $1
          AND (u.username ILIKE $2 ESCAPE '!' OR u.display_name ILIKE $2 ESCAPE '!')
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = $1))
        ORDER BY (u.username ILIKE $3 ESCAPE '!') DESC, u.username LIMIT 20`,
      [me, `%${escapeLike(q)}%`, `${escapeLike(q)}%`],
    );
    res.json({
      items: result.rows.map((r) => ({ id: r.id, username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url })),
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Notifications and push tokens                                        */
/* ------------------------------------------------------------------ */

usersRouter.get(
  "/me/notifications",
  requireAuth,
  validate(notificationsQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const qy = getQuery<z.infer<typeof notificationsQuerySchema>>(req);
    const params: unknown[] = [req.auth!.userId];
    const unread = qy.unreadOnly === "true" ? "AND n.read_at IS NULL" : "";
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "n.created_at", "n.id");
    params.push(qy.limit + 1);
    const result = await query<{
      id: string;
      type: string;
      title: string;
      body: string;
      data: Record<string, unknown>;
      read_at: Date | null;
      created_at: Date;
      cursor_t: string;
    }>(
      `SELECT n.id, n.type, n.title, n.body, n.data, n.read_at, n.created_at, n.created_at::text AS cursor_t
         FROM notifications n WHERE n.user_id = $1 ${unread} ${cursorSql}
        ORDER BY n.created_at DESC, n.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({
      items: page.items.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        data: n.data,
        read: n.read_at !== null,
        createdAt: n.created_at,
      })),
      nextCursor: page.nextCursor,
    });
  }),
);

usersRouter.get(
  "/me/notifications/unread-count",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query<{ n: number }>("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", [req.auth!.userId]);
    res.json({ unread: result.rows[0]?.n ?? 0 });
  }),
);

usersRouter.post(
  "/me/notifications/read",
  requireAuth,
  validate(markReadSchema),
  asyncHandler(async (req, res) => {
    const b = req.body as z.infer<typeof markReadSchema>;
    const result = b.all
      ? await query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL", [req.auth!.userId])
      : await query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND id = ANY($2::uuid[]) AND read_at IS NULL", [
          req.auth!.userId,
          b.ids,
        ]);
    res.json({ updated: result.rowCount ?? 0 });
  }),
);

usersRouter.delete(
  "/me/notifications/:id",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    await query("DELETE FROM notifications WHERE id = $1 AND user_id = $2", [id, req.auth!.userId]);
    res.status(204).end();
  }),
);

usersRouter.post(
  "/me/push-tokens",
  requireAuth,
  writeLimiter,
  validate(pushTokenSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const b = req.body as z.infer<typeof pushTokenSchema>;
    if (b.platform !== "web" && !/^(Expo|Exponent)PushToken\[.+\]$/.test(b.token)) {
      throw new HttpError(400, "That is not a valid push token.", "validation_error");
    }
    await withTransaction(async (client) => {
      // A device token belongs to whoever signed in on it last.
      await client.query(
        `INSERT INTO push_tokens (token, user_id, platform) VALUES ($1, $2, $3)
         ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, last_used_at = now()`,
        [b.token, userId, b.platform],
      );
      await client.query(
        `DELETE FROM push_tokens WHERE user_id = $1 AND token NOT IN
           (SELECT token FROM push_tokens WHERE user_id = $1 ORDER BY last_used_at DESC LIMIT $2)`,
        [userId, MAX_PUSH_TOKENS],
      );
    });
    res.status(204).end();
  }),
);

usersRouter.delete(
  "/me/push-tokens",
  requireAuth,
  validate(pushTokenDeleteSchema),
  asyncHandler(async (req, res) => {
    const b = req.body as z.infer<typeof pushTokenDeleteSchema>;
    await query("DELETE FROM push_tokens WHERE token = $1 AND user_id = $2", [b.token, req.auth!.userId]);
    res.status(204).end();
  }),
);

/* ------------------------------------------------------------------ */
/* Signed-in devices                                                    */
/* ------------------------------------------------------------------ */

usersRouter.get(
  "/me/sessions",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query<{ id: string; user_agent: string | null; ip: string | null; created_at: Date; last_active: Date }>(
      `SELECT DISTINCT ON (t.family_id) t.family_id AS id, t.user_agent, host(t.ip) AS ip, t.created_at,
              (SELECT max(t2.created_at) FROM refresh_tokens t2 WHERE t2.family_id = t.family_id) AS last_active
         FROM refresh_tokens t
        WHERE t.user_id = $1 AND t.revoked_at IS NULL AND t.expires_at > now()
        ORDER BY t.family_id, t.created_at DESC`,
      [req.auth!.userId],
    );
    res.json({
      items: result.rows
        .map((r) => ({ id: r.id, device: r.user_agent, ipHint: maskIp(r.ip), lastActive: r.last_active }))
        .sort((a, b) => new Date(b.lastActive).getTime() - new Date(a.lastActive).getTime()),
    });
  }),
);

usersRouter.delete(
  "/me/sessions/:familyId",
  requireAuth,
  validate(familyParams, "params"),
  asyncHandler(async (req, res) => {
    const { familyId } = getParams<z.infer<typeof familyParams>>(req);
    await query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND family_id = $2 AND revoked_at IS NULL", [
      req.auth!.userId,
      familyId,
    ]);
    await recordAudit(req, { action: "auth.session_revoked", targetType: "session", targetId: familyId });
    res.status(204).end();
  }),
);

/* ------------------------------------------------------------------ */
/* Emergency contacts                                                   */
/* ------------------------------------------------------------------ */

usersRouter.get(
  "/me/emergency-contacts",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query<ContactRow>(`${CONTACT_SELECT} WHERE c.user_id = $1 ORDER BY c.created_at`, [req.auth!.userId]);
    res.json({ items: result.rows.map(toContact), max: MAX_CONTACTS });
  }),
);

usersRouter.post(
  "/me/emergency-contacts",
  requireAuth,
  writeLimiter,
  validate(createContactSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const b = req.body as z.infer<typeof createContactSchema>;
    const count = await query<{ n: number }>("SELECT count(*)::int AS n FROM emergency_contacts WHERE user_id = $1", [userId]);
    if ((count.rows[0]?.n ?? 0) >= MAX_CONTACTS) {
      throw new HttpError(400, `You can add up to ${MAX_CONTACTS} emergency contacts.`, "too_many_contacts");
    }
    const linkedId = b.linkedUsername ? await resolveLinkedUser(b.linkedUsername, userId) : null;
    const inserted = await query<{ id: string }>(
      `INSERT INTO emergency_contacts (user_id, name, relationship, phone_enc, email_enc, linked_user_id, notify_kinds)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::text[], ARRAY['lost','medical','safety'])) RETURNING id`,
      [
        userId,
        sanitizeUserText(b.name, 80),
        b.relationship ? sanitizeUserText(b.relationship, 40) : null,
        b.phone ? encryptField(b.phone) : null,
        b.email ? encryptField(b.email) : null,
        linkedId,
        b.notifyKinds ?? null,
      ],
    );
    const created = await query<ContactRow>(`${CONTACT_SELECT} WHERE c.id = $1`, [inserted.rows[0]!.id]);
    res.status(201).json({ contact: toContact(created.rows[0]!) });
  }),
);

usersRouter.patch(
  "/me/emergency-contacts/:id",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(patchContactSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof patchContactSchema>;
    const params: unknown[] = [id, userId];
    const sets: string[] = [];
    const add = (column: string, value: unknown, cast = ""): void => {
      params.push(value);
      sets.push(`${column} = $${params.length}${cast}`);
    };
    if (b.name !== undefined) add("name", sanitizeUserText(b.name, 80));
    if (b.relationship !== undefined) add("relationship", sanitizeUserText(b.relationship, 40));
    if (b.phone !== undefined) add("phone_enc", encryptField(b.phone));
    if (b.email !== undefined) add("email_enc", encryptField(b.email));
    if (b.notifyKinds !== undefined) add("notify_kinds", b.notifyKinds, "::text[]");
    if (b.linkedUsername !== undefined) add("linked_user_id", await resolveLinkedUser(b.linkedUsername, userId));
    if (sets.length === 0) throw new HttpError(400, "Nothing to update.", "validation_error");

    const result = await query(`UPDATE emergency_contacts SET ${sets.join(", ")} WHERE id = $1 AND user_id = $2`, params);
    if (!result.rowCount) throw new HttpError(404, "Contact not found.", "not_found");
    const updated = await query<ContactRow>(`${CONTACT_SELECT} WHERE c.id = $1`, [id]);
    res.json({ contact: toContact(updated.rows[0]!) });
  }),
);

usersRouter.delete(
  "/me/emergency-contacts/:id",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    await query("DELETE FROM emergency_contacts WHERE id = $1 AND user_id = $2", [id, req.auth!.userId]);
    res.status(204).end();
  }),
);

/* ------------------------------------------------------------------ */
/* Helper mode                                                          */
/* ------------------------------------------------------------------ */

usersRouter.get(
  "/me/helper",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query<{ enabled: boolean; radius_m: number; medical_trained: boolean; last_seen_at: Date | null }>(
      "SELECT enabled, radius_m, medical_trained, last_seen_at FROM helper_profiles WHERE user_id = $1",
      [req.auth!.userId],
    );
    const h = result.rows[0];
    res.json({
      helper: { enabled: h?.enabled ?? false, radiusM: h?.radius_m ?? 3000, medicalTrained: h?.medical_trained ?? false, lastSeenAt: h?.last_seen_at ?? null },
    });
  }),
);

usersRouter.put(
  "/me/helper",
  requireAuth,
  writeLimiter,
  validate(helperSchema),
  asyncHandler(async (req, res) => {
    const b = req.body as z.infer<typeof helperSchema>;
    await query(
      `INSERT INTO helper_profiles (user_id, enabled, radius_m, medical_trained) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled, radius_m = EXCLUDED.radius_m,
         medical_trained = EXCLUDED.medical_trained, updated_at = now(),
         last_location = CASE WHEN EXCLUDED.enabled THEN helper_profiles.last_location ELSE NULL END,
         last_seen_at = CASE WHEN EXCLUDED.enabled THEN helper_profiles.last_seen_at ELSE NULL END`,
      [req.auth!.userId, b.enabled, b.radiusM, b.medicalTrained],
    );
    res.json({ helper: { enabled: b.enabled, radiusM: b.radiusM, medicalTrained: b.medicalTrained } });
  }),
);

usersRouter.post(
  "/me/helper/location",
  requireAuth,
  writeLimiter,
  validate(coordinateSchema),
  asyncHandler(async (req, res) => {
    const b = req.body as z.infer<typeof coordinateSchema>;
    const result = await query(
      `UPDATE helper_profiles SET last_location = ST_SetSRID(ST_MakePoint($2::float8, $3::float8), 4326)::geography, last_seen_at = now()
        WHERE user_id = $1 AND enabled = TRUE`,
      [req.auth!.userId, b.lng, b.lat],
    );
    if (!result.rowCount) throw new HttpError(409, "Turn on helper mode first.", "helper_disabled");
    res.status(204).end();
  }),
);

/* ------------------------------------------------------------------ */
/* Data export and account deletion                                     */
/* ------------------------------------------------------------------ */

usersRouter.post(
  "/me/export",
  requireAuth,
  authLimiter,
  validate(passwordSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const { password } = req.body as z.infer<typeof passwordSchema>;
    await requirePassword(userId, password);

    const [profile, marks, media, comments, likes, follows, blocks, contacts, hunts, huntProgress, helpRequests] = await Promise.all([
      query(
        `SELECT id, email, username, display_name, bio, default_visibility, follow_policy, locale, email_verified_at, created_at, last_login_at
           FROM users WHERE id = $1`,
        [userId],
      ),
      query(
        `SELECT m.id, m.title, m.description, ST_Y(m.location::geometry) AS lat, ST_X(m.location::geometry) AS lng, m.place_name,
                m.category, m.transport_mode, m.visibility, m.hide_exact_location, m.visited_at, m.tags,
                ST_AsGeoJSON(m.trail::geometry, 6)::json AS trail, m.created_at, m.deleted_at
           FROM marks m WHERE m.owner_id = $1 ORDER BY m.created_at LIMIT 5000`,
        [userId],
      ),
      query("SELECT mark_id, url, caption, created_at FROM mark_media WHERE owner_id = $1 LIMIT 20000", [userId]),
      query("SELECT id, mark_id, body, created_at FROM mark_comments WHERE author_id = $1 AND deleted_at IS NULL LIMIT 20000", [userId]),
      query("SELECT mark_id, created_at FROM mark_likes WHERE user_id = $1 LIMIT 20000", [userId]),
      query(
        `SELECT follower_id, followee_id, status, created_at FROM follows WHERE follower_id = $1 OR followee_id = $1 LIMIT 20000`,
        [userId],
      ),
      query("SELECT blocked_id, created_at FROM blocks WHERE blocker_id = $1", [userId]),
      query<ContactRow>(`${CONTACT_SELECT} WHERE c.user_id = $1`, [userId]),
      query("SELECT id, title, status, visibility, created_at FROM hunts WHERE owner_id = $1 AND deleted_at IS NULL", [userId]),
      query("SELECT hunt_id, checkpoint_id, found_at, points_awarded FROM hunt_progress WHERE user_id = $1", [userId]),
      query(
        `SELECT id, kind, message, status, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, created_at, resolved_at
           FROM help_requests WHERE requester_id = $1`,
        [userId],
      ),
    ]);

    await recordAudit(req, { action: "user.data_exported", targetType: "user", targetId: userId });
    res.setHeader("Content-Disposition", 'attachment; filename="emarksthespot-my-data.json"');
    res.setHeader("Cache-Control", "no-store");
    res.json({
      exportedAt: new Date().toISOString(),
      profile: profile.rows[0],
      marks: marks.rows,
      photos: media.rows,
      comments: comments.rows,
      likes: likes.rows,
      follows: follows.rows,
      blocks: blocks.rows,
      emergencyContacts: contacts.rows.map(toContact),
      hunts: hunts.rows,
      huntProgress: huntProgress.rows,
      helpRequests: helpRequests.rows,
    });
  }),
);

usersRouter.post(
  "/me/delete",
  requireAuth,
  authLimiter,
  validate(deleteSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const b = req.body as z.infer<typeof deleteSchema>;
    if (req.auth!.isAdmin) throw new HttpError(403, "Admin accounts must be removed by a super admin.", "forbidden");
    await requirePassword(userId, b.password);

    await withTransaction(async (client) => {
      await client.query("UPDATE users SET status = 'deleted', deleted_at = now(), deletion_requested_at = now() WHERE id = $1", [userId]);
      await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
      await client.query("DELETE FROM push_tokens WHERE user_id = $1", [userId]);
      await client.query("DELETE FROM emergency_contacts WHERE user_id = $1", [userId]);
      await client.query("DELETE FROM helper_profiles WHERE user_id = $1", [userId]);
      await client.query("UPDATE mark_shares SET revoked_at = now() WHERE created_by = $1 AND revoked_at IS NULL", [userId]);
    });
    await recordAudit(req, { action: "user.account_deleted", targetType: "user", targetId: userId });
    res.status(204).end();
  }),
);

/* ------------------------------------------------------------------ */
/* Public profile (keep LAST: "/:username" matches anything)            */
/* ------------------------------------------------------------------ */

usersRouter.get(
  "/:username",
  requireAuth,
  validate(usernameParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { username } = getParams<z.infer<typeof usernameParams>>(req);
    const result = await query(
      `SELECT u.id, u.username, u.display_name, u.avatar_url, u.bio, u.follow_policy, u.created_at,
              (SELECT count(*)::int FROM marks m WHERE m.owner_id = u.id AND m.visibility = 'public' AND m.deleted_at IS NULL AND m.moderation_status = 'ok') AS public_marks,
              (SELECT count(*)::int FROM follows f WHERE f.followee_id = u.id AND f.status = 'accepted') AS followers_count,
              (SELECT count(*)::int FROM follows f WHERE f.follower_id = u.id AND f.status = 'accepted') AS following_count,
              EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followee_id = u.id AND f.status = 'accepted') AS i_follow,
              EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followee_id = u.id AND f.status = 'pending') AS i_requested,
              EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = u.id AND f.followee_id = $1 AND f.status = 'accepted') AS follows_me,
              EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = $1 AND b.blocked_id = u.id) AS i_blocked
         FROM users u
        WHERE u.username = $2 AND u.status = 'active'
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = u.id AND b.blocked_id = $1)`,
      [me, username],
    );
    const u = result.rows[0];
    if (!u) throw new HttpError(404, "User not found.", "not_found");
    res.json({
      user: {
        id: u.id,
        username: u.username,
        displayName: u.display_name,
        avatarUrl: u.avatar_url,
        bio: u.bio,
        followPolicy: u.follow_policy,
        joinedAt: u.created_at,
        isMe: u.id === me,
        counts: { publicMarks: u.public_marks, followers: u.followers_count, following: u.following_count },
        relationship: {
          iFollow: u.i_follow,
          iRequested: u.i_requested,
          followsMe: u.follows_me,
          isFriend: u.i_follow && u.follows_me,
          iBlocked: u.i_blocked,
        },
      },
    });
  }),
);

// File: server/src/modules/users/users.ts
// End of file