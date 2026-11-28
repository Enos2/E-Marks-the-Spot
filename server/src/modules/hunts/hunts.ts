/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/hunts/hunts.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Treasure hunts: create a hunt with checkpoints, invite people or let anyone join, play it (clues, hints, GPS-verified finds),
 *   see a leaderboard, and chat with the other players. Mounted at /api/v1/hunts.
 *
 * DETAILED EXPLANATION:
 *   OPEN vs INVITE-ONLY: "open" hunts are listed for everyone to discover and join. "invite_only" hunts are visible only to members.
 *   People get in by an INVITATION from an organiser, a secret JOIN CODE, or by sending a JOIN REQUEST that an organiser approves.
 *   ROLES: owner (the creator: full control), organizer (invites, approves, removes players, moderates chat, announces), player.
 *   LIFE CYCLE: draft (owner builds checkpoints) -> POST /:id/start -> active (players can find checkpoints) -> POST /:id/end -> ended.
 *   Checkpoints can only be edited while the hunt is a draft, so nobody is surprised mid-game. Optional start and end times are
 *   enforced when a find is submitted.
 *   CREATING:   POST /  PATCH /:id  DELETE /:id  POST /:id/start  POST /:id/end  checkpoints: GET/POST/PATCH/DELETE + POST reorder.
 *   DISCOVERING: GET /discover (open hunts, optionally near a point)  GET /mine  GET /invitations  GET /:id  GET /meta.
 *   MEMBERS:    join, request-join, leave, invite, accept/decline invitation, members list, approve, remove, set role, join code, announce.
 *   PLAYING:    GET /:id/play (your progress and the clues you have unlocked)
 *               GET /:id/checkpoints/:cpId/hint?lat&lng ("cold ... burning" distance band, never the location)
 *               POST /:id/checkpoints/:cpId/found (the GPS-verified find)   GET /:id/leaderboard
 *   CHAT:       GET /:id/chat (poll with ?after=<lastId>, history with ?before=)   POST /:id/chat   DELETE /:id/chat/:messageId
 *   ANTI-CHEATING (the checks run on the SERVER, never trust the phone):
 *     - a checkpoint's location is NEVER sent to players, only its clue;
 *     - sequential hunts unlock one checkpoint at a time; free hunts unlock all clues;
 *     - the reported GPS accuracy must be better than HUNT_MAX_ACCURACY_M and the distance within the checkpoint radius;
 *     - speed check: moving between two finds faster than HUNT_MAX_SPEED_MS is rejected and recorded in the audit log;
 *     - secret codes are stored hashed; 8 wrong tries in 10 minutes lock that checkpoint for the player;
 *     - checkpoints can require a photo as proof (uploaded through /media/sign with purpose "checkpoint").
 *   SAFETY: organisers are responsible for not placing checkpoints on private land or in protected or dangerous areas (the apps show
 *   this warning when creating a hunt). Players can use the "I am lost" button (modules/help) with the hunt linked, which also alerts
 *   the organisers.
 *
 * CONNECTS TO: lib/geo, lib/pagination, lib/notify, lib/ai-client (chat screening, fails open), lib/visibility, modules/media (uploads).
 *
 * AI NOTE: Static routes (meta, discover, mine, invitations) stay ABOVE "/:id". Never return checkpoint coordinates to a player.
 *          Hunts of other people return 404 (not 403) when the viewer may not see them.
 */
import crypto from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { aiConfigured, cloudinaryEnabled, env } from "../../config/config";
import { query, withTransaction } from "../../db/database";
import {
  HttpError,
  asyncHandler,
  recordAudit,
  requireAuth,
  validate,
  writeLimiter,
} from "../../middleware/security-middleware";
import { constantTimeEqual, hashToken, sanitizeUserText } from "../../security/security-core";
import { coordinateSchema, haversineMeters, latSchema, lngSchema, roundCoord } from "../../lib/geo";
import { applyCursor, buildPage, decodeCursor, pageQuerySchema } from "../../lib/pagination";
import { moderateText } from "../../lib/ai-client";
import { notifyUser, notifyUsers } from "../../lib/notify";
import { assertCanInteract } from "../../lib/visibility";

export const huntsRouter = Router();

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;

const MAX_HUNTS_PER_USER = 20;
const MAX_CHECKPOINTS = 50;
const JOIN_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const idParams = z.object({ id: z.string().uuid() });
const cpParams = z.object({ id: z.string().uuid(), cpId: z.string().uuid() });
const memberParams = z.object({ id: z.string().uuid(), userId: z.string().uuid() });
const messageParams = z.object({ id: z.string().uuid(), messageId: z.coerce.number().int().min(1) });

const isoDate = z.string().datetime({ offset: true });
const areaHintSchema = z.object({ lat: latSchema, lng: lngSchema, radiusM: z.number().int().min(100).max(100_000) }).strict();

const createHuntSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).optional(),
    visibility: z.enum(["open", "invite_only"]).default("invite_only"),
    revealMode: z.enum(["sequential", "free"]).default("sequential"),
    startsAt: isoDate.optional(),
    endsAt: isoDate.optional(),
    maxPlayers: z.number().int().min(2).max(10_000).optional(),
    areaHint: areaHintSchema.optional(),
  })
  .strict()
  .refine((b) => !b.startsAt || !b.endsAt || new Date(b.endsAt) > new Date(b.startsAt), "The end must be after the start.");

const updateHuntSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    visibility: z.enum(["open", "invite_only"]).optional(),
    revealMode: z.enum(["sequential", "free"]).optional(),
    startsAt: isoDate.nullable().optional(),
    endsAt: isoDate.nullable().optional(),
    maxPlayers: z.number().int().min(2).max(10_000).nullable().optional(),
    areaHint: areaHintSchema.nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, "Nothing to update.")
  .refine((b) => !b.startsAt || !b.endsAt || new Date(b.endsAt) > new Date(b.startsAt), "The end must be after the start.");

const discoverQuerySchema = pageQuerySchema
  .extend({
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    radius: z.coerce.number().min(1000).max(200_000).default(50_000),
  })
  .refine((q) => (q.lat === undefined) === (q.lng === undefined), "Send both lat and lng.");

const mineQuerySchema = pageQuerySchema.extend({
  status: z.enum(["draft", "active", "ended"]).optional(),
  role: z.enum(["owner", "player"]).optional(),
});

const checkpointSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    clue: z.string().trim().min(1).max(1000),
    location: z.object({ lat: latSchema, lng: lngSchema }).strict(),
    radiusM: z.number().int().min(5).max(500).default(30),
    secretCode: z.string().trim().min(3).max(40).optional(),
    points: z.number().int().min(0).max(1000).default(10),
    requiresPhoto: z.boolean().default(false),
  })
  .strict();

const updateCheckpointSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    clue: z.string().trim().min(1).max(1000).optional(),
    location: z.object({ lat: latSchema, lng: lngSchema }).strict().optional(),
    radiusM: z.number().int().min(5).max(500).optional(),
    secretCode: z.string().trim().min(3).max(40).nullable().optional(),
    points: z.number().int().min(0).max(1000).optional(),
    requiresPhoto: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, "Nothing to update.");

const reorderSchema = z.object({ order: z.array(z.string().uuid()).min(1).max(MAX_CHECKPOINTS) }).strict();
const joinSchema = z.object({ code: z.string().trim().min(4).max(20).optional() }).strict();
const inviteSchema = z.object({ username: z.string().regex(/^[A-Za-z0-9_]{3,30}$/) }).strict();
const roleSchema = z.object({ role: z.enum(["organizer", "player"]) }).strict();
const announceSchema = z.object({ title: z.string().trim().max(80).optional(), body: z.string().trim().min(1).max(300) }).strict();
const chatSchema = z.object({ body: z.string().trim().min(1).max(1000) }).strict();
const chatQuerySchema = z.object({
  after: z.coerce.number().int().min(0).optional(),
  before: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const hintQuerySchema = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) });
const foundSchema = z
  .object({
    location: coordinateSchema,
    code: z.string().trim().max(40).optional(),
    photoPublicId: z.string().regex(/^[A-Za-z0-9/_-]{10,250}$/).optional(),
  })
  .strict();

/* ------------------------------------------------------------------ */
/* Hunt loading and permissions                                         */
/* ------------------------------------------------------------------ */

interface HuntRow {
  id: string;
  owner_id: string;
  owner_username: string;
  owner_display_name: string;
  title: string;
  description: string | null;
  cover_url: string | null;
  visibility: string;
  status: string;
  reveal_mode: string;
  starts_at: Date | null;
  ends_at: Date | null;
  max_players: number | null;
  hint_lat: number | null;
  hint_lng: number | null;
  area_hint_radius_m: number | null;
  moderation_status: string;
  created_at: Date;
  cursor_t: string;
  players: number;
  checkpoints: number;
  my_role: string | null;
  my_status: string | null;
}

/** Shared SELECT. $1 must be the viewer's user id. */
const HUNT_SELECT = `SELECT h.id, h.owner_id, ou.username AS owner_username, ou.display_name AS owner_display_name,
  h.title, h.description, h.cover_url, h.visibility, h.status, h.reveal_mode, h.starts_at, h.ends_at, h.max_players,
  ST_Y(h.area_hint::geometry) AS hint_lat, ST_X(h.area_hint::geometry) AS hint_lng, h.area_hint_radius_m,
  h.moderation_status, h.created_at, h.created_at::text AS cursor_t,
  (SELECT count(*)::int FROM hunt_members x WHERE x.hunt_id = h.id AND x.status = 'active' AND x.role <> 'owner') AS players,
  (SELECT count(*)::int FROM hunt_checkpoints c WHERE c.hunt_id = h.id) AS checkpoints,
  mm.role AS my_role, mm.status AS my_status
  FROM hunts h JOIN users ou ON ou.id = h.owner_id
  LEFT JOIN hunt_members mm ON mm.hunt_id = h.id AND mm.user_id = $1::uuid`;

const notBlockedSql = (viewerParam: string, userColumn: string): string =>
  `NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${viewerParam}::uuid AND b.blocked_id = ${userColumn})
                                         OR (b.blocker_id = ${userColumn} AND b.blocked_id = ${viewerParam}::uuid))`;

const isManager = (h: HuntRow): boolean => h.my_status === "active" && (h.my_role === "owner" || h.my_role === "organizer");
const isOwner = (h: HuntRow): boolean => h.my_status === "active" && h.my_role === "owner";

function requireManager(h: HuntRow): void {
  if (!isManager(h)) throw new HttpError(403, "Only the organisers of this hunt can do that.", "forbidden");
}
function requireOwner(h: HuntRow): void {
  if (!isOwner(h)) throw new HttpError(403, "Only the creator of this hunt can do that.", "forbidden");
}

/** Loads a hunt the viewer is allowed to see, or throws 404. */
async function loadHunt(huntId: string, viewerId: string): Promise<HuntRow> {
  const result = await query<HuntRow>(
    `${HUNT_SELECT}
      WHERE h.id = $2 AND h.deleted_at IS NULL AND ou.status = 'active'
        AND (h.owner_id = $1::uuid OR ${notBlockedSql("$1", "h.owner_id")})`,
    [viewerId, huntId],
  );
  const h = result.rows[0];
  if (!h) throw new HttpError(404, "Hunt not found.", "not_found");

  const isMember = h.my_status !== null && ["invited", "requested", "active"].includes(h.my_status);
  const mine = h.owner_id === viewerId;
  if (h.moderation_status !== "ok" && !mine) throw new HttpError(404, "Hunt not found.", "not_found");
  const publicView = h.visibility === "open" && h.status !== "draft";
  if (!mine && !isMember && !publicView) throw new HttpError(404, "Hunt not found.", "not_found");
  return h;
}

function toHunt(h: HuntRow, viewerId: string) {
  return {
    id: h.id,
    title: h.title,
    description: h.description,
    coverUrl: h.cover_url,
    visibility: h.visibility,
    status: h.status,
    revealMode: h.reveal_mode,
    startsAt: h.starts_at,
    endsAt: h.ends_at,
    maxPlayers: h.max_players,
    areaHint:
      h.hint_lat !== null && h.hint_lng !== null
        ? { lat: roundCoord(h.hint_lat), lng: roundCoord(h.hint_lng), radiusM: h.area_hint_radius_m }
        : null,
    owner: { id: h.owner_id, username: h.owner_username, displayName: h.owner_display_name },
    counts: { players: h.players, checkpoints: h.checkpoints },
    me: { role: h.my_role, status: h.my_status, isOwner: h.owner_id === viewerId, isManager: isManager(h) },
    createdAt: h.created_at,
  };
}

async function sendHunt(res: import("express").Response, huntId: string, viewerId: string, status = 200): Promise<void> {
  const h = await loadHunt(huntId, viewerId);
  let joinCodeSet: boolean | undefined;
  if (isManager(h)) {
    const code = await query<{ has_code: boolean }>("SELECT (join_code_hash IS NOT NULL) AS has_code FROM hunts WHERE id = $1", [huntId]);
    joinCodeSet = code.rows[0]?.has_code ?? false;
  }
  res.status(status).json({ hunt: { ...toHunt(h, viewerId), ...(joinCodeSet !== undefined ? { joinCodeSet } : {}) } });
}

/** Adds (or re-activates) a member while respecting max_players. Race-safe: the hunt row is locked during the check. */
async function activateMember(huntId: string, userId: string, role: "player" | "organizer" = "player"): Promise<void> {
  await withTransaction(async (client) => {
    const hunt = await client.query<{ max_players: number | null }>("SELECT max_players FROM hunts WHERE id = $1 FOR UPDATE", [huntId]);
    const max = hunt.rows[0]?.max_players;
    if (max !== null && max !== undefined) {
      const count = await client.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM hunt_members WHERE hunt_id = $1 AND status = 'active' AND role <> 'owner' AND user_id <> $2",
        [huntId, userId],
      );
      if ((count.rows[0]?.n ?? 0) >= max) throw new HttpError(409, "This hunt is full.", "hunt_full");
    }
    await client.query(
      `INSERT INTO hunt_members (hunt_id, user_id, role, status) VALUES ($1, $2, $3, 'active')
       ON CONFLICT (hunt_id, user_id) DO UPDATE SET status = 'active', joined_at = now()`,
      [huntId, userId, role],
    );
  });
}

async function managerIds(huntId: string, exceptUserId?: string): Promise<string[]> {
  const result = await query<{ user_id: string }>(
    "SELECT user_id FROM hunt_members WHERE hunt_id = $1 AND status = 'active' AND role IN ('owner', 'organizer') AND user_id <> $2::uuid",
    [huntId, exceptUserId ?? null],
  );
  return result.rows.map((r) => r.user_id);
}

async function displayNameOf(userId: string): Promise<string> {
  const r = await query<{ display_name: string }>("SELECT display_name FROM users WHERE id = $1", [userId]);
  return r.rows[0]?.display_name ?? "Someone";
}

const normalizeCode = (code: string): string => code.trim().toLowerCase().replace(/\s+/g, "");

function makeJoinCode(): string {
  let code = "";
  for (let i = 0; i < 8; i++) code += JOIN_CODE_ALPHABET[crypto.randomInt(0, JOIN_CODE_ALPHABET.length)];
  return code;
}

function distanceBand(meters: number): { band: "burning" | "hot" | "warm" | "cool" | "cold"; message: string } {
  if (meters <= 50) return { band: "burning", message: "You are almost on top of it!" };
  if (meters <= 150) return { band: "hot", message: "Very close - look around carefully." };
  if (meters <= 500) return { band: "warm", message: "Getting warmer. Keep going." };
  if (meters <= 2000) return { band: "cool", message: "You are in the general area." };
  return { band: "cold", message: "Still far away." };
}

const checkpointPhotoUrl = (publicId: string): string =>
  `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/image/upload/f_auto,q_auto,w_1600,c_limit/${publicId}`;

/* ------------------------------------------------------------------ */
/* Static reads (above /:id)                                            */
/* ------------------------------------------------------------------ */

huntsRouter.get("/meta", (_req, res) => {
  res.json({
    limits: { hunts: MAX_HUNTS_PER_USER, checkpoints: MAX_CHECKPOINTS, gpsAccuracyM: env.HUNT_MAX_ACCURACY_M, maxPlayers: 10_000 },
    visibilities: ["open", "invite_only"],
    revealModes: ["sequential", "free"],
    safetyNotice:
      "Never place checkpoints on private land, in protected areas, near roads, cliffs or water, or anywhere that is unsafe or illegal to enter. Organisers are responsible for their hunts.",
  });
});

huntsRouter.get(
  "/discover",
  requireAuth,
  validate(discoverQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const qy = getQuery<z.infer<typeof discoverQuerySchema>>(req);
    const params: unknown[] = [me];
    const where = [
      "h.visibility = 'open'",
      "h.status = 'active'",
      "h.deleted_at IS NULL",
      "h.moderation_status = 'ok'",
      "ou.status = 'active'",
      "h.owner_id <> $1::uuid",
      notBlockedSql("$1", "h.owner_id"),
    ];
    if (qy.lat !== undefined && qy.lng !== undefined) {
      params.push(qy.lng, qy.lat, qy.radius);
      const n = params.length;
      where.push(
        `h.area_hint IS NOT NULL AND ST_DWithin(h.area_hint, ST_SetSRID(ST_MakePoint($${n - 2}::float8, $${n - 1}::float8), 4326)::geography, $${n}::float8)`,
      );
    }
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "h.created_at", "h.id");
    params.push(qy.limit + 1);
    const result = await query<HuntRow>(
      `${HUNT_SELECT} WHERE ${where.join(" AND ")} ${cursorSql} ORDER BY h.created_at DESC, h.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({ items: page.items.map((h) => toHunt(h, me)), nextCursor: page.nextCursor });
  }),
);

huntsRouter.get(
  "/mine",
  requireAuth,
  validate(mineQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const qy = getQuery<z.infer<typeof mineQuerySchema>>(req);
    const params: unknown[] = [me];
    const where = ["mm.user_id = $1::uuid", "mm.status IN ('active', 'requested')", "h.deleted_at IS NULL", "ou.status = 'active'"];
    if (qy.status) {
      params.push(qy.status);
      where.push(`h.status = $${params.length}`);
    }
    if (qy.role === "owner") where.push("mm.role = 'owner'");
    if (qy.role === "player") where.push("mm.role <> 'owner'");
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "h.created_at", "h.id");
    params.push(qy.limit + 1);
    const result = await query<HuntRow>(
      `${HUNT_SELECT} WHERE ${where.join(" AND ")} ${cursorSql} ORDER BY h.created_at DESC, h.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({ items: page.items.map((h) => toHunt(h, me)), nextCursor: page.nextCursor });
  }),
);

huntsRouter.get(
  "/invitations",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const result = await query<HuntRow>(
      `${HUNT_SELECT} WHERE mm.user_id = $1::uuid AND mm.status = 'invited' AND h.deleted_at IS NULL AND ou.status = 'active'
        ORDER BY h.created_at DESC LIMIT 50`,
      [me],
    );
    res.json({ items: result.rows.map((h) => toHunt(h, me)) });
  }),
);

/* ------------------------------------------------------------------ */
/* Create, read, update, delete, start, end                             */
/* ------------------------------------------------------------------ */

huntsRouter.post(
  "/",
  requireAuth,
  writeLimiter,
  validate(createHuntSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const b = req.body as z.infer<typeof createHuntSchema>;
    const title = sanitizeUserText(b.title, 120);
    if (!title) throw new HttpError(400, "A hunt needs a title.", "validation_error");

    const id = await withTransaction(async (client) => {
      const count = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM hunts WHERE owner_id = $1 AND deleted_at IS NULL", [me]);
      if ((count.rows[0]?.n ?? 0) >= MAX_HUNTS_PER_USER) {
        throw new HttpError(400, `You can have up to ${MAX_HUNTS_PER_USER} hunts. Delete an old one first.`, "too_many_hunts");
      }
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO hunts (owner_id, title, description, visibility, reveal_mode, starts_at, ends_at, max_players, area_hint, area_hint_radius_m)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, $8,
                 CASE WHEN $9::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($9::float8, $10::float8), 4326)::geography END, $11)
         RETURNING id`,
        [
          me,
          title,
          b.description ? sanitizeUserText(b.description, 2000) : null,
          b.visibility,
          b.revealMode,
          b.startsAt ?? null,
          b.endsAt ?? null,
          b.maxPlayers ?? null,
          b.areaHint?.lng ?? null,
          b.areaHint?.lat ?? null,
          b.areaHint?.radiusM ?? null,
        ],
      );
      const huntId = inserted.rows[0]!.id;
      await client.query("INSERT INTO hunt_members (hunt_id, user_id, role, status) VALUES ($1, $2, 'owner', 'active')", [huntId, me]);
      return huntId;
    });
    await sendHunt(res, id, me, 201);
  }),
);

huntsRouter.get(
  "/:id",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    await sendHunt(res, getParams<z.infer<typeof idParams>>(req).id, req.auth!.userId);
  }),
);

huntsRouter.patch(
  "/:id",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(updateHuntSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof updateHuntSchema>;
    const h = await loadHunt(id, me);
    requireOwner(h);

    if (h.status !== "draft" && (b.visibility !== undefined || b.revealMode !== undefined || b.startsAt !== undefined || b.areaHint !== undefined)) {
      throw new HttpError(409, "After a hunt has started you can only change its title, description, end time and player limit.", "hunt_locked");
    }

    const params: unknown[] = [id];
    const sets: string[] = [];
    const add = (column: string, value: unknown, cast = ""): void => {
      params.push(value);
      sets.push(`${column} = $${params.length}${cast}`);
    };
    if (b.title !== undefined) add("title", sanitizeUserText(b.title, 120));
    if (b.description !== undefined) add("description", b.description === null ? null : sanitizeUserText(b.description, 2000));
    if (b.visibility !== undefined) add("visibility", b.visibility);
    if (b.revealMode !== undefined) add("reveal_mode", b.revealMode);
    if (b.startsAt !== undefined) add("starts_at", b.startsAt, "::timestamptz");
    if (b.endsAt !== undefined) add("ends_at", b.endsAt, "::timestamptz");
    if (b.maxPlayers !== undefined) add("max_players", b.maxPlayers);
    if (b.areaHint !== undefined) {
      if (b.areaHint === null) {
        sets.push("area_hint = NULL", "area_hint_radius_m = NULL");
      } else {
        params.push(b.areaHint.lng, b.areaHint.lat);
        sets.push(`area_hint = ST_SetSRID(ST_MakePoint($${params.length - 1}::float8, $${params.length}::float8), 4326)::geography`);
        add("area_hint_radius_m", b.areaHint.radiusM);
      }
    }
    await query(`UPDATE hunts SET ${sets.join(", ")} WHERE id = $1 AND deleted_at IS NULL`, params);
    await sendHunt(res, id, me);
  }),
);

huntsRouter.delete(
  "/:id",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    requireOwner(await loadHunt(id, me));
    await query("UPDATE hunts SET deleted_at = now(), status = CASE WHEN status = 'active' THEN 'ended' ELSE status END WHERE id = $1", [id]);
    res.status(204).end();
  }),
);

huntsRouter.post(
  "/:id/start",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const h = await loadHunt(id, me);
    requireOwner(h);
    if (h.status !== "draft") throw new HttpError(409, "This hunt was already started.", "hunt_locked");
    if (h.checkpoints < 1) throw new HttpError(400, "Add at least one checkpoint before starting the hunt.", "no_checkpoints");

    await query("UPDATE hunts SET status = 'active', starts_at = COALESCE(starts_at, now()) WHERE id = $1", [id]);
    const members = await query<{ user_id: string }>(
      "SELECT user_id FROM hunt_members WHERE hunt_id = $1 AND status IN ('active', 'invited') AND user_id <> $2",
      [id, me],
    );
    await notifyUsers(members.rows.map((m) => m.user_id), {
      type: "hunt.started",
      title: "The hunt has started!",
      body: `"${h.title}" is now live. Open the app to see your first clue.`,
      data: { huntId: id },
    });
    await sendHunt(res, id, me);
  }),
);

huntsRouter.post(
  "/:id/end",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const h = await loadHunt(id, me);
    requireOwner(h);
    if (h.status !== "active") throw new HttpError(409, "Only a running hunt can be ended.", "hunt_locked");

    await query("UPDATE hunts SET status = 'ended', ends_at = CASE WHEN ends_at IS NULL OR ends_at > now() THEN now() ELSE ends_at END WHERE id = $1", [id]);
    const members = await query<{ user_id: string }>("SELECT user_id FROM hunt_members WHERE hunt_id = $1 AND status = 'active' AND user_id <> $2", [id, me]);
    await notifyUsers(members.rows.map((m) => m.user_id), {
      type: "hunt.ended",
      title: "The hunt is over",
      body: `"${h.title}" has ended. See the final leaderboard!`,
      data: { huntId: id },
    });
    await sendHunt(res, id, me);
  }),
);

/* ------------------------------------------------------------------ */
/* Checkpoints (organisers)                                             */
/* ------------------------------------------------------------------ */

interface CheckpointAdminRow {
  id: string;
  sort_order: number;
  title: string;
  clue: string;
  lat: number;
  lng: number;
  radius_m: number;
  points: number;
  requires_photo: boolean;
  has_code: boolean;
}

const CHECKPOINT_ADMIN_SELECT = `SELECT c.id, c.sort_order, c.title, c.clue, ST_Y(c.location::geometry) AS lat, ST_X(c.location::geometry) AS lng,
  c.radius_m, c.points, c.requires_photo, (c.secret_code_hash IS NOT NULL) AS has_code FROM hunt_checkpoints c`;

const toCheckpointAdmin = (c: CheckpointAdminRow) => ({
  id: c.id,
  order: c.sort_order + 1,
  title: c.title,
  clue: c.clue,
  location: { lat: c.lat, lng: c.lng },
  radiusM: c.radius_m,
  points: c.points,
  requiresPhoto: c.requires_photo,
  hasSecretCode: c.has_code,
});

function requireDraft(h: HuntRow): void {
  if (h.status !== "draft") throw new HttpError(409, "Checkpoints can only be changed before the hunt starts.", "hunt_locked");
}

huntsRouter.get(
  "/:id/checkpoints",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    requireManager(await loadHunt(id, req.auth!.userId));
    const result = await query<CheckpointAdminRow>(`${CHECKPOINT_ADMIN_SELECT} WHERE c.hunt_id = $1 ORDER BY c.sort_order`, [id]);
    res.json({ items: result.rows.map(toCheckpointAdmin) });
  }),
);

huntsRouter.post(
  "/:id/checkpoints",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(checkpointSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof checkpointSchema>;
    const h = await loadHunt(id, me);
    requireOwner(h);
    requireDraft(h);
    if (h.checkpoints >= MAX_CHECKPOINTS) throw new HttpError(400, `A hunt can have up to ${MAX_CHECKPOINTS} checkpoints.`, "too_many_checkpoints");

    const inserted = await query<{ id: string }>(
      `INSERT INTO hunt_checkpoints (hunt_id, sort_order, title, clue, location, radius_m, secret_code_hash, points, requires_photo)
       VALUES ($1, COALESCE((SELECT max(sort_order) + 1 FROM hunt_checkpoints WHERE hunt_id = $1), 0), $2, $3,
               ST_SetSRID(ST_MakePoint($4::float8, $5::float8), 4326)::geography, $6, $7, $8, $9)
       RETURNING id`,
      [
        id,
        sanitizeUserText(b.title, 120),
        sanitizeUserText(b.clue, 1000),
        b.location.lng,
        b.location.lat,
        b.radiusM,
        b.secretCode ? hashToken(normalizeCode(b.secretCode)) : null,
        b.points,
        b.requiresPhoto,
      ],
    );
    const created = await query<CheckpointAdminRow>(`${CHECKPOINT_ADMIN_SELECT} WHERE c.id = $1`, [inserted.rows[0]!.id]);
    res.status(201).json({ checkpoint: toCheckpointAdmin(created.rows[0]!) });
  }),
);

huntsRouter.post(
  "/:id/checkpoints/reorder",
  requireAuth,
  validate(idParams, "params"),
  validate(reorderSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof reorderSchema>;
    const h = await loadHunt(id, me);
    requireOwner(h);
    requireDraft(h);

    await withTransaction(async (client) => {
      const existing = await client.query<{ id: string }>("SELECT id FROM hunt_checkpoints WHERE hunt_id = $1 FOR UPDATE", [id]);
      const have = new Set(existing.rows.map((r) => r.id));
      if (have.size !== b.order.length || !b.order.every((cp) => have.has(cp)) || new Set(b.order).size !== b.order.length) {
        throw new HttpError(400, "Send every checkpoint of this hunt exactly once.", "validation_error");
      }
      // Two steps because (hunt_id, sort_order) must stay unique at every moment.
      await client.query("UPDATE hunt_checkpoints SET sort_order = -sort_order - 1 WHERE hunt_id = $1", [id]);
      for (let index = 0; index < b.order.length; index++) {
        await client.query("UPDATE hunt_checkpoints SET sort_order = $3 WHERE id = $1 AND hunt_id = $2", [b.order[index], id, index]);
      }
    });
    const result = await query<CheckpointAdminRow>(`${CHECKPOINT_ADMIN_SELECT} WHERE c.hunt_id = $1 ORDER BY c.sort_order`, [id]);
    res.json({ items: result.rows.map(toCheckpointAdmin) });
  }),
);

huntsRouter.patch(
  "/:id/checkpoints/:cpId",
  requireAuth,
  writeLimiter,
  validate(cpParams, "params"),
  validate(updateCheckpointSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id, cpId } = getParams<z.infer<typeof cpParams>>(req);
    const b = req.body as z.infer<typeof updateCheckpointSchema>;
    const h = await loadHunt(id, me);
    requireOwner(h);
    requireDraft(h);

    const params: unknown[] = [cpId, id];
    const sets: string[] = [];
    const add = (column: string, value: unknown): void => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (b.title !== undefined) add("title", sanitizeUserText(b.title, 120));
    if (b.clue !== undefined) add("clue", sanitizeUserText(b.clue, 1000));
    if (b.radiusM !== undefined) add("radius_m", b.radiusM);
    if (b.points !== undefined) add("points", b.points);
    if (b.requiresPhoto !== undefined) add("requires_photo", b.requiresPhoto);
    if (b.secretCode !== undefined) add("secret_code_hash", b.secretCode === null ? null : hashToken(normalizeCode(b.secretCode)));
    if (b.location !== undefined) {
      params.push(b.location.lng, b.location.lat);
      sets.push(`location = ST_SetSRID(ST_MakePoint($${params.length - 1}::float8, $${params.length}::float8), 4326)::geography`);
    }
    const result = await query(`UPDATE hunt_checkpoints SET ${sets.join(", ")} WHERE id = $1 AND hunt_id = $2`, params);
    if (!result.rowCount) throw new HttpError(404, "Checkpoint not found.", "not_found");
    const updated = await query<CheckpointAdminRow>(`${CHECKPOINT_ADMIN_SELECT} WHERE c.id = $1`, [cpId]);
    res.json({ checkpoint: toCheckpointAdmin(updated.rows[0]!) });
  }),
);

huntsRouter.delete(
  "/:id/checkpoints/:cpId",
  requireAuth,
  validate(cpParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id, cpId } = getParams<z.infer<typeof cpParams>>(req);
    const h = await loadHunt(id, me);
    requireOwner(h);
    requireDraft(h);
    await query("DELETE FROM hunt_checkpoints WHERE id = $1 AND hunt_id = $2", [cpId, id]);
    res.status(204).end();
  }),
);

/* ------------------------------------------------------------------ */
/* Members: join, invite, requests, roles, announcements                */
/* ------------------------------------------------------------------ */

huntsRouter.post(
  "/:id/join",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(joinSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof joinSchema>;
    const h = await loadHunt(id, me);

    if (h.my_status === "active") return void (await sendHunt(res, id, me));
    if (h.my_status === "removed") throw new HttpError(403, "You were removed from this hunt.", "forbidden");
    if (h.status !== "active") throw new HttpError(409, "This hunt is not open for joining right now.", "hunt_not_active");

    let allowed = h.visibility === "open" || h.my_status === "invited";
    if (!allowed && b.code) {
      const stored = await query<{ join_code_hash: string | null }>("SELECT join_code_hash FROM hunts WHERE id = $1", [id]);
      const hash = stored.rows[0]?.join_code_hash;
      allowed = Boolean(hash && constantTimeEqual(hash, hashToken(normalizeCode(b.code))));
    }
    if (!allowed) throw new HttpError(403, "This hunt is invite-only. Ask the organiser for an invitation or a code.", "invite_only");

    await activateMember(id, me);
    const name = await displayNameOf(me);
    await notifyUsers(await managerIds(id, me), {
      type: "hunt.joined",
      title: "New player",
      body: `${name} joined "${h.title}"`,
      data: { huntId: id, userId: me },
      push: false,
    });
    await sendHunt(res, id, me);
  }),
);

huntsRouter.post(
  "/:id/request-join",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const h = await loadHunt(id, me);
    if (h.my_status === "active") throw new HttpError(409, "You are already in this hunt.", "already_member");
    if (h.my_status === "removed") throw new HttpError(403, "You were removed from this hunt.", "forbidden");
    if (h.my_status === "invited") throw new HttpError(409, "You were invited. Accept the invitation instead.", "already_invited");
    if (h.status === "ended") throw new HttpError(409, "This hunt has ended.", "hunt_not_active");

    await query(
      `INSERT INTO hunt_members (hunt_id, user_id, role, status) VALUES ($1, $2, 'player', 'requested')
       ON CONFLICT (hunt_id, user_id) DO UPDATE SET status = 'requested', joined_at = now() WHERE hunt_members.status = 'left'`,
      [id, me],
    );
    await notifyUsers(await managerIds(id, me), {
      type: "hunt.request",
      title: "Request to join",
      body: `${await displayNameOf(me)} wants to join "${h.title}"`,
      data: { huntId: id, userId: me },
    });
    res.status(202).json({ status: "requested" });
  }),
);

huntsRouter.post(
  "/:id/leave",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const h = await loadHunt(id, me);
    if (isOwner(h)) throw new HttpError(400, "The creator cannot leave. End or delete the hunt instead.", "validation_error");
    await query("UPDATE hunt_members SET status = 'left' WHERE hunt_id = $1 AND user_id = $2 AND status IN ('active', 'requested', 'invited')", [id, me]);
    res.status(204).end();
  }),
);

huntsRouter.post(
  "/:id/invite",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(inviteSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof inviteSchema>;
    const h = await loadHunt(id, me);
    requireManager(h);
    if (h.status === "ended") throw new HttpError(409, "This hunt has ended.", "hunt_not_active");

    const target = await query<{ id: string }>("SELECT id FROM users WHERE username = $1 AND status = 'active'", [b.username]);
    const targetId = target.rows[0]?.id;
    if (!targetId) throw new HttpError(404, "No user with that username.", "not_found");
    if (targetId === me) throw new HttpError(400, "You are already in this hunt.", "validation_error");
    await assertCanInteract(me, targetId);

    const existing = await query<{ status: string }>("SELECT status FROM hunt_members WHERE hunt_id = $1 AND user_id = $2", [id, targetId]);
    const status = existing.rows[0]?.status;
    if (status === "active") throw new HttpError(409, "That person is already in this hunt.", "already_member");
    if (status === "removed" && !isOwner(h)) throw new HttpError(403, "Only the creator can invite someone who was removed.", "forbidden");

    if (status === "requested") {
      await activateMember(id, targetId);
      await notifyUser(targetId, { type: "hunt.request_accepted", title: "You are in!", body: `You can now play "${h.title}"`, data: { huntId: id } });
    } else {
      await query(
        `INSERT INTO hunt_members (hunt_id, user_id, role, status) VALUES ($1, $2, 'player', 'invited')
         ON CONFLICT (hunt_id, user_id) DO UPDATE SET status = 'invited', joined_at = now()`,
        [id, targetId],
      );
      await notifyUser(targetId, {
        type: "hunt.invite",
        title: "Treasure hunt invitation",
        body: `${await displayNameOf(me)} invited you to "${h.title}"`,
        data: { huntId: id },
      });
    }
    res.status(204).end();
  }),
);

huntsRouter.post(
  "/:id/invitation/accept",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const h = await loadHunt(id, me);
    if (h.my_status !== "invited") throw new HttpError(404, "Invitation not found.", "not_found");
    if (h.status === "ended") throw new HttpError(409, "This hunt has ended.", "hunt_not_active");
    await activateMember(id, me);
    await notifyUsers(await managerIds(id, me), {
      type: "hunt.joined",
      title: "Invitation accepted",
      body: `${await displayNameOf(me)} joined "${h.title}"`,
      data: { huntId: id, userId: me },
      push: false,
    });
    await sendHunt(res, id, me);
  }),
);

huntsRouter.post(
  "/:id/invitation/decline",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    await query("DELETE FROM hunt_members WHERE hunt_id = $1 AND user_id = $2 AND status = 'invited'", [id, req.auth!.userId]);
    res.status(204).end();
  }),
);

huntsRouter.get(
  "/:id/members",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const h = await loadHunt(id, me);
    if (h.my_status !== "active") throw new HttpError(403, "Only members can see the player list.", "forbidden");
    const statuses = isManager(h) ? "('active', 'invited', 'requested')" : "('active')";

    const result = await query<{
      id: string;
      role: string;
      status: string;
      joined_at: Date;
      username: string;
      display_name: string;
      avatar_url: string | null;
      points: number;
    }>(
      `SELECT hm.user_id AS id, hm.role, hm.status, hm.joined_at, u.username, u.display_name, u.avatar_url,
              (SELECT COALESCE(sum(p.points_awarded), 0)::int FROM hunt_progress p WHERE p.hunt_id = hm.hunt_id AND p.user_id = hm.user_id) AS points
         FROM hunt_members hm JOIN users u ON u.id = hm.user_id
        WHERE hm.hunt_id = $1 AND hm.status IN ${statuses} AND u.status = 'active' AND ${notBlockedSql("$2", "u.id")}
        ORDER BY (hm.role = 'owner') DESC, (hm.role = 'organizer') DESC, hm.joined_at LIMIT 500`,
      [id, me],
    );
    res.json({
      items: result.rows.map((m) => ({
        id: m.id,
        username: m.username,
        displayName: m.display_name,
        avatarUrl: m.avatar_url,
        role: m.role,
        status: m.status,
        joinedAt: m.joined_at,
        points: m.points,
      })),
    });
  }),
);

huntsRouter.post(
  "/:id/members/:userId/approve",
  requireAuth,
  validate(memberParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id, userId } = getParams<z.infer<typeof memberParams>>(req);
    const h = await loadHunt(id, me);
    requireManager(h);
    const pending = await query("SELECT 1 FROM hunt_members WHERE hunt_id = $1 AND user_id = $2 AND status = 'requested'", [id, userId]);
    if (!pending.rowCount) throw new HttpError(404, "Request not found.", "not_found");
    await activateMember(id, userId);
    await notifyUser(userId, { type: "hunt.request_accepted", title: "You are in!", body: `You can now play "${h.title}"`, data: { huntId: id } });
    res.status(204).end();
  }),
);

huntsRouter.post(
  "/:id/members/:userId/remove",
  requireAuth,
  validate(memberParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id, userId } = getParams<z.infer<typeof memberParams>>(req);
    const h = await loadHunt(id, me);
    requireManager(h);
    const target = await query<{ role: string }>("SELECT role FROM hunt_members WHERE hunt_id = $1 AND user_id = $2", [id, userId]);
    const role = target.rows[0]?.role;
    if (!role) throw new HttpError(404, "Member not found.", "not_found");
    if (role === "owner") throw new HttpError(400, "The creator cannot be removed.", "validation_error");
    if (role === "organizer" && !isOwner(h)) throw new HttpError(403, "Only the creator can remove an organiser.", "forbidden");
    await query("UPDATE hunt_members SET status = 'removed' WHERE hunt_id = $1 AND user_id = $2", [id, userId]);
    await recordAudit(req, { action: "hunt.member_removed", targetType: "hunt", targetId: id, metadata: { userId } });
    res.status(204).end();
  }),
);

huntsRouter.post(
  "/:id/members/:userId/role",
  requireAuth,
  validate(memberParams, "params"),
  validate(roleSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id, userId } = getParams<z.infer<typeof memberParams>>(req);
    const b = req.body as z.infer<typeof roleSchema>;
    requireOwner(await loadHunt(id, me));
    const result = await query(
      "UPDATE hunt_members SET role = $3 WHERE hunt_id = $1 AND user_id = $2 AND status = 'active' AND role <> 'owner'",
      [id, userId, b.role],
    );
    if (!result.rowCount) throw new HttpError(404, "Member not found.", "not_found");
    res.status(204).end();
  }),
);

huntsRouter.post(
  "/:id/join-code",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    requireOwner(await loadHunt(id, me));
    const code = makeJoinCode();
    await query("UPDATE hunts SET join_code_hash = $2 WHERE id = $1", [id, hashToken(normalizeCode(code))]);
    // The plain code is shown ONCE. Only its hash is stored.
    res.status(201).json({ code, note: "Share this code with the people you want to invite. It is shown only now." });
  }),
);

huntsRouter.delete(
  "/:id/join-code",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    requireOwner(await loadHunt(id, me));
    await query("UPDATE hunts SET join_code_hash = NULL WHERE id = $1", [id]);
    res.status(204).end();
  }),
);

huntsRouter.post(
  "/:id/announce",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(announceSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof announceSchema>;
    const h = await loadHunt(id, me);
    requireManager(h);
    const members = await query<{ user_id: string }>("SELECT user_id FROM hunt_members WHERE hunt_id = $1 AND status = 'active' AND user_id <> $2", [id, me]);
    const sent = await notifyUsers(members.rows.map((m) => m.user_id), {
      type: "hunt.announcement",
      title: sanitizeUserText(b.title ?? h.title, 80),
      body: sanitizeUserText(b.body, 300),
      data: { huntId: id },
    });
    res.json({ notified: sent });
  }),
);

/* ------------------------------------------------------------------ */
/* Playing                                                              */
/* ------------------------------------------------------------------ */

interface PlayRow {
  id: string;
  sort_order: number;
  title: string;
  clue: string;
  radius_m: number;
  points: number;
  requires_photo: boolean;
  needs_code: boolean;
  found_at: Date | null;
  points_awarded: number | null;
}

huntsRouter.get(
  "/:id/play",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const h = await loadHunt(id, me);
    if (h.my_status !== "active") throw new HttpError(403, "Join this hunt to play it.", "forbidden");

    const result = await query<PlayRow>(
      `SELECT c.id, c.sort_order, c.title, c.clue, c.radius_m, c.points, c.requires_photo, (c.secret_code_hash IS NOT NULL) AS needs_code,
              p.found_at, p.points_awarded
         FROM hunt_checkpoints c LEFT JOIN hunt_progress p ON p.checkpoint_id = c.id AND p.user_id = $2
        WHERE c.hunt_id = $1 ORDER BY c.sort_order`,
      [id, me],
    );
    const rows = result.rows;
    const firstUnfound = rows.findIndex((r) => r.found_at === null);
    const found = rows.filter((r) => r.found_at !== null);
    const totalPoints = found.reduce((sum, r) => sum + (r.points_awarded ?? 0), 0);

    res.json({
      hunt: toHunt(h, me),
      progress: { found: found.length, total: rows.length, points: totalPoints, completed: rows.length > 0 && found.length === rows.length },
      checkpoints: rows.map((r, index) => {
        const revealed = r.found_at !== null || h.reveal_mode === "free" || index === firstUnfound;
        return revealed
          ? {
              id: r.id,
              order: index + 1,
              title: r.title,
              clue: r.clue,
              radiusM: r.radius_m,
              points: r.points,
              requiresPhoto: r.requires_photo,
              needsCode: r.needs_code,
              found: r.found_at !== null,
              foundAt: r.found_at,
              pointsAwarded: r.points_awarded,
            }
          : { order: index + 1, locked: true };
      }),
    });
  }),
);

interface CheckpointPlayRow {
  id: string;
  sort_order: number;
  lat: number;
  lng: number;
  radius_m: number;
  points: number;
  requires_photo: boolean;
  secret_code_hash: string | null;
  found: boolean;
}

async function loadPlayableCheckpoints(huntId: string, userId: string): Promise<CheckpointPlayRow[]> {
  const result = await query<CheckpointPlayRow>(
    `SELECT c.id, c.sort_order, ST_Y(c.location::geometry) AS lat, ST_X(c.location::geometry) AS lng, c.radius_m, c.points,
            c.requires_photo, c.secret_code_hash, (p.checkpoint_id IS NOT NULL) AS found
       FROM hunt_checkpoints c LEFT JOIN hunt_progress p ON p.checkpoint_id = c.id AND p.user_id = $2
      WHERE c.hunt_id = $1 ORDER BY c.sort_order`,
    [huntId, userId],
  );
  return result.rows;
}

/** Throws unless the player is currently allowed to work on this checkpoint (sequential hunts: only the next one). */
function assertUnlocked(h: HuntRow, rows: CheckpointPlayRow[], cpId: string): CheckpointPlayRow {
  const target = rows.find((c) => c.id === cpId);
  if (!target) throw new HttpError(404, "Checkpoint not found.", "not_found");
  if (target.found) throw new HttpError(409, "You already found this checkpoint.", "already_found");
  if (h.reveal_mode === "sequential") {
    const next = rows.find((c) => !c.found);
    if (next?.id !== cpId) throw new HttpError(409, "Find the earlier checkpoints first.", "locked");
  }
  return target;
}

huntsRouter.get(
  "/:id/checkpoints/:cpId/hint",
  requireAuth,
  writeLimiter,
  validate(cpParams, "params"),
  validate(hintQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id, cpId } = getParams<z.infer<typeof cpParams>>(req);
    const qy = getQuery<z.infer<typeof hintQuerySchema>>(req);
    const h = await loadHunt(id, me);
    if (h.my_status !== "active" || h.my_role === "owner") throw new HttpError(403, "Only players can ask for hints.", "forbidden");
    if (h.status !== "active") throw new HttpError(409, "This hunt is not running.", "hunt_not_active");
    const target = assertUnlocked(h, await loadPlayableCheckpoints(id, me), cpId);

    const meters = haversineMeters({ lat: qy.lat, lng: qy.lng }, { lat: target.lat, lng: target.lng });
    res.json(distanceBand(meters));
  }),
);

huntsRouter.post(
  "/:id/checkpoints/:cpId/found",
  requireAuth,
  writeLimiter,
  validate(cpParams, "params"),
  validate(foundSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id, cpId } = getParams<z.infer<typeof cpParams>>(req);
    const b = req.body as z.infer<typeof foundSchema>;
    const h = await loadHunt(id, me);

    if (h.my_status !== "active" || h.my_role === "owner") throw new HttpError(403, "Only players can find checkpoints.", "forbidden");
    if (h.status !== "active") throw new HttpError(409, "This hunt is not running.", "hunt_not_active");
    const now = new Date();
    if (h.starts_at && now < h.starts_at) throw new HttpError(403, "This hunt has not started yet.", "hunt_not_started");
    if (h.ends_at && now > h.ends_at) throw new HttpError(403, "This hunt has ended.", "hunt_ended");

    const accuracy = b.location.accuracy;
    if (accuracy === undefined || accuracy > env.HUNT_MAX_ACCURACY_M) {
      throw new HttpError(
        422,
        `Your GPS signal is too weak (it must be accurate to ${env.HUNT_MAX_ACCURACY_M} m or better). Move to open sky and try again.`,
        "gps_inaccurate",
      );
    }

    const rows = await loadPlayableCheckpoints(id, me);
    const target = assertUnlocked(h, rows, cpId);

    const here = { lat: b.location.lat, lng: b.location.lng };
    const distance = haversineMeters(here, { lat: target.lat, lng: target.lng });
    if (distance > target.radius_m) {
      throw new HttpError(422, "You are not close enough to this checkpoint yet.", "too_far", { hint: distanceBand(distance) });
    }

    if (target.secret_code_hash) {
      const failed = await query<{ n: number }>(
        `SELECT count(*)::int AS n FROM audit_logs
          WHERE actor_id = $1 AND action = 'hunt.code_failed' AND target_id = $2 AND created_at > now() - interval '10 minutes'`,
        [me, cpId],
      );
      if ((failed.rows[0]?.n ?? 0) >= 8) throw new HttpError(429, "Too many wrong codes. Please wait a few minutes.", "too_many_attempts");
      const given = b.code ? hashToken(normalizeCode(b.code)) : "";
      if (!given || !constantTimeEqual(target.secret_code_hash, given)) {
        await recordAudit(req, { action: "hunt.code_failed", targetType: "checkpoint", targetId: cpId });
        throw new HttpError(403, "That code is not correct.", "wrong_code");
      }
    }

    if ((target.requires_photo || b.photoPublicId) && !cloudinaryEnabled) {
      throw new HttpError(503, "Photo proof is not available on this server yet.", "media_unavailable");
    }
    if (target.requires_photo && !b.photoPublicId) throw new HttpError(400, "This checkpoint needs a photo as proof.", "photo_required");

    // Speed check against the player's previous find in this hunt.
    const last = await query<{ lat: number; lng: number; found_at: Date }>(
      `SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, found_at
         FROM hunt_progress WHERE hunt_id = $1 AND user_id = $2 AND location IS NOT NULL ORDER BY found_at DESC LIMIT 1`,
      [id, me],
    );
    const previous = last.rows[0];
    if (previous) {
      const meters = haversineMeters({ lat: previous.lat, lng: previous.lng }, here);
      const seconds = Math.max((now.getTime() - previous.found_at.getTime()) / 1000, 1);
      if (meters > 300 && meters / seconds > env.HUNT_MAX_SPEED_MS) {
        await recordAudit(req, {
          action: "hunt.suspicious_move",
          targetType: "hunt",
          targetId: id,
          metadata: { meters: Math.round(meters), seconds: Math.round(seconds) },
        });
        throw new HttpError(422, "Your position moved too far, too fast. Turn off any location-spoofing apps and try again.", "suspicious_movement");
      }
    }

    const totals = await withTransaction(async (client) => {
      let photoUrl: string | null = null;
      if (b.photoPublicId) {
        const upload = await client.query(
          "SELECT 1 FROM media_uploads WHERE public_id = $1 AND owner_id = $2 AND purpose = 'checkpoint' AND attached = FALSE FOR UPDATE",
          [b.photoPublicId, me],
        );
        if (!upload.rowCount) throw new HttpError(400, "That photo upload was not found or was already used.", "invalid_upload");
        photoUrl = checkpointPhotoUrl(b.photoPublicId);
        await client.query("UPDATE media_uploads SET attached = TRUE WHERE public_id = $1", [b.photoPublicId]);
      }

      const inserted = await client.query(
        `INSERT INTO hunt_progress (hunt_id, user_id, checkpoint_id, location, accuracy_m, photo_url, points_awarded)
         VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4::float8, $5::float8), 4326)::geography, $6, $7, $8)
         ON CONFLICT DO NOTHING`,
        [id, me, cpId, here.lng, here.lat, accuracy, photoUrl, target.points],
      );
      if (!inserted.rowCount) throw new HttpError(409, "You already found this checkpoint.", "already_found");

      const sums = await client.query<{ found: number; points: number }>(
        "SELECT count(*)::int AS found, COALESCE(sum(points_awarded), 0)::int AS points FROM hunt_progress WHERE hunt_id = $1 AND user_id = $2",
        [id, me],
      );
      return sums.rows[0]!;
    });

    const completed = totals.found >= rows.length;
    if (completed) {
      await notifyUsers(await managerIds(id, me), {
        type: "hunt.completed",
        title: "A player finished the hunt!",
        body: `${await displayNameOf(me)} found every checkpoint of "${h.title}" (${totals.points} points)`,
        data: { huntId: id, userId: me },
      });
    }
    res.json({
      found: true,
      pointsAwarded: target.points,
      totalPoints: totals.points,
      foundCount: totals.found,
      total: rows.length,
      completed,
    });
  }),
);

huntsRouter.get(
  "/:id/leaderboard",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const h = await loadHunt(id, me);
    if (h.my_status !== "active") throw new HttpError(403, "Join this hunt to see the leaderboard.", "forbidden");

    const result = await query<{
      id: string;
      username: string;
      display_name: string;
      avatar_url: string | null;
      points: number;
      found: number;
      last_found_at: Date | null;
    }>(
      `SELECT hm.user_id AS id, u.username, u.display_name, u.avatar_url,
              COALESCE(sum(p.points_awarded), 0)::int AS points, count(p.checkpoint_id)::int AS found, max(p.found_at) AS last_found_at
         FROM hunt_members hm
         JOIN users u ON u.id = hm.user_id
         LEFT JOIN hunt_progress p ON p.hunt_id = hm.hunt_id AND p.user_id = hm.user_id
        WHERE hm.hunt_id = $1 AND hm.status = 'active' AND hm.role <> 'owner' AND u.status = 'active' AND ${notBlockedSql("$2", "u.id")}
        GROUP BY hm.user_id, u.username, u.display_name, u.avatar_url
        ORDER BY points DESC, last_found_at ASC NULLS LAST, u.username LIMIT 100`,
      [id, me],
    );
    res.json({
      total: h.checkpoints,
      items: result.rows.map((r, index) => ({
        rank: index + 1,
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        avatarUrl: r.avatar_url,
        points: r.points,
        found: r.found,
        lastFoundAt: r.last_found_at,
        isMe: r.id === me,
      })),
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Chat                                                                 */
/* ------------------------------------------------------------------ */

huntsRouter.get(
  "/:id/chat",
  requireAuth,
  validate(idParams, "params"),
  validate(chatQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const qy = getQuery<z.infer<typeof chatQuerySchema>>(req);
    const h = await loadHunt(id, me);
    if (h.my_status !== "active") throw new HttpError(403, "Join this hunt to read its chat.", "forbidden");

    const params: unknown[] = [id, me];
    let condition = "";
    let order = "DESC";
    if (qy.after !== undefined) {
      params.push(qy.after);
      condition = `AND m.id > $${params.length}::bigint`;
      order = "ASC";
    } else if (qy.before !== undefined) {
      params.push(qy.before);
      condition = `AND m.id < $${params.length}::bigint`;
    }
    params.push(qy.limit);

    const result = await query<{
      id: string;
      body: string;
      created_at: Date;
      author_id: string;
      username: string;
      display_name: string;
      avatar_url: string | null;
    }>(
      `SELECT m.id::text AS id, m.body, m.created_at, u.id AS author_id, u.username, u.display_name, u.avatar_url
         FROM hunt_messages m JOIN users u ON u.id = m.author_id
        WHERE m.hunt_id = $1 AND m.deleted_at IS NULL AND ${notBlockedSql("$2", "u.id")} ${condition}
        ORDER BY m.id ${order} LIMIT $${params.length}`,
      params,
    );
    const rows = order === "DESC" ? [...result.rows].reverse() : result.rows;
    res.json({
      items: rows.map((m) => ({
        id: m.id,
        body: m.body,
        createdAt: m.created_at,
        isMine: m.author_id === me,
        author: { id: m.author_id, username: m.username, displayName: m.display_name, avatarUrl: m.avatar_url },
      })),
      latestId: rows.length > 0 ? rows[rows.length - 1]!.id : null,
    });
  }),
);

huntsRouter.post(
  "/:id/chat",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(chatSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof chatSchema>;
    const h = await loadHunt(id, me);
    if (h.my_status !== "active") throw new HttpError(403, "Join this hunt to chat.", "forbidden");

    const body = sanitizeUserText(b.body, 1000);
    if (!body) throw new HttpError(400, "A message cannot be empty.", "validation_error");
    if (aiConfigured && (await moderateText(body)).flagged) {
      throw new HttpError(400, "That message looks like it breaks our community rules. Please rephrase it.", "content_flagged");
    }

    const inserted = await query<{ id: string; created_at: Date }>(
      "INSERT INTO hunt_messages (hunt_id, author_id, body) VALUES ($1, $2, $3) RETURNING id::text AS id, created_at",
      [id, me, body],
    );
    res.status(201).json({ message: { id: inserted.rows[0]!.id, body, createdAt: inserted.rows[0]!.created_at, isMine: true } });
  }),
);

huntsRouter.delete(
  "/:id/chat/:messageId",
  requireAuth,
  validate(messageParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id, messageId } = getParams<z.infer<typeof messageParams>>(req);
    const h = await loadHunt(id, me);
    const params: unknown[] = [messageId, id];
    let condition = "";
    if (!isManager(h)) {
      params.push(me);
      condition = `AND author_id = $${params.length}`;
    }
    const result = await query(
      `UPDATE hunt_messages SET deleted_at = now() WHERE id = $1::bigint AND hunt_id = $2 AND deleted_at IS NULL ${condition}`,
      params,
    );
    if (!result.rowCount) throw new HttpError(404, "Message not found.", "not_found");
    res.status(204).end();
  }),
);

// File: server/src/modules/hunts/hunts.ts
// End of file