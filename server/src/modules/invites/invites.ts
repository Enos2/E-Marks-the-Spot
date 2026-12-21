/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/invites/invites.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Invite-only sign-up for the closed beta: one-time invite codes, the check on the sign-up screen, the gate in front of the registration route, and the admin tools to make and revoke codes.
 *
 * DETAILED EXPLANATION:
 *   SWITCH: set BETA_INVITE_REQUIRED=true in server/.env to make sign-up invite-only (any other value, or nothing, leaves sign-up open). Read at each request, so no restart logic is needed beyond the setting.
 *   PUBLIC (invitesRouter at /api/v1/invites):
 *     GET  /required   {required: boolean} so the sign-up screen knows whether to ask for a code.
 *     POST /check      body {code}: when the code is valid (unused, not revoked, not expired) the server remembers it in a short-lived secure cookie (30 minutes, httpOnly) and answers {ok: true}.
 *                      A wrong code answers 400. Rate limited. When invites are not required it answers {ok: true, required: false} and sets nothing.
 *   THE GATE (betaGate, registered in app.ts before the auth routes, for POST /api/v1/auth/register only): when invites are required it reads the cookie, CLAIMS the code atomically (so two people cannot
 *   use one code at the same time), lets the registration continue, and afterwards marks the code USED by the new member if the registration succeeded, or RELEASES it if it failed. A claim that is never
 *   finished frees itself after 10 minutes. Without a valid code the registration answers 403 "invite_required". The cookie is cleared on every attempt. The auth module itself is untouched.
 *   ADMIN (adminInvitesRouter at /api/v1/admin/invites, needs system.manage): GET / (the codes with their state and who used them), POST / {count 1-50, note, days 1-90} makes codes (shown once in the
 *   answer and always visible in the list), POST /:code/revoke. Creating and revoking are audited.
 *
 * CONNECTS TO: lib/invite-codes.ts, db table invite_codes (migration 015), app.ts, web pages/register.page.tsx and components/admin/CommunityPanel.tsx.
 *
 * AI NOTE: Never log a code. Keep the claim, release and use steps atomic and keep the success test as "any 2xx". The gate must stay specific to the register route.
 */
import type { RequestHandler } from "express";
import { Router, type Request } from "express";
import { z } from "zod";
import { isProd } from "../../config/config";
import { query } from "../../db/database";
import { generateInviteCode, normalizeInviteCode } from "../../lib/invite-codes";
import { HttpError, asyncHandler, recordAudit, requireAdmin, requireAuth, requirePermission, validate, writeLimiter } from "../../middleware/security-middleware";

export const invitesRouter = Router();
export const adminInvitesRouter = Router();

export const INVITE_COOKIE = "emts_invite";
const COOKIE_PATH = "/api/v1";
const COOKIE_MINUTES = 30;

const getParams = <T>(req: Request): T => req.params as unknown as T;
const getBody = <T>(req: Request): T => req.body as unknown as T;

export const inviteRequired = (): boolean => (process.env["BETA_INVITE_REQUIRED"] ?? "").trim().toLowerCase() === "true";

/* ------------------------------------------------------------------ */
/* Data functions (exported for the tests)                              */
/* ------------------------------------------------------------------ */

export async function inviteIsValid(code: string): Promise<boolean> {
  const result = await query("SELECT 1 FROM invite_codes WHERE code = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()", [code]);
  return (result.rowCount ?? 0) > 0;
}

/** Reserves a valid code for one sign-up. Returns false when it is unknown, used, revoked, expired or already reserved in the last 10 minutes. */
export async function claimInvite(code: string): Promise<boolean> {
  const result = await query(
    `UPDATE invite_codes SET claimed_at = now()
      WHERE code = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()
        AND (claimed_at IS NULL OR claimed_at < now() - interval '10 minutes')`,
    [code],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function releaseInvite(code: string): Promise<void> {
  await query("UPDATE invite_codes SET claimed_at = NULL WHERE code = $1 AND used_at IS NULL", [code]);
}

export async function markInviteUsed(code: string, email: string): Promise<void> {
  await query("UPDATE invite_codes SET used_at = now(), used_by = (SELECT id FROM users WHERE email = $2), claimed_at = NULL WHERE code = $1 AND used_at IS NULL", [code, email]);
}

export async function createInvites(adminId: string | null, count: number, note: string | null, days: number): Promise<string[]> {
  const made: string[] = [];
  let guard = 0;
  while (made.length < count && guard < count * 5) {
    guard += 1;
    const code = generateInviteCode();
    const inserted = await query(
      "INSERT INTO invite_codes (code, note, created_by, expires_at) VALUES ($1, $2, $3, now() + make_interval(days => $4::int)) ON CONFLICT (code) DO NOTHING",
      [code, note, adminId, days],
    );
    if ((inserted.rowCount ?? 0) > 0) made.push(code);
  }
  return made;
}

export async function listInvites() {
  const result = await query<{
    code: string;
    note: string | null;
    created_at: Date;
    expires_at: Date;
    revoked_at: Date | null;
    used_at: Date | null;
    claimed_at: Date | null;
    used_by: string | null;
  }>(
    `SELECT c.code, c.note, c.created_at, c.expires_at, c.revoked_at, c.used_at, c.claimed_at, u.username::text AS used_by
       FROM invite_codes c LEFT JOIN users u ON u.id = c.used_by ORDER BY c.created_at DESC LIMIT 200`,
  );
  const now = Date.now();
  return result.rows.map((r) => ({
    code: r.code,
    note: r.note,
    createdAt: new Date(r.created_at).toISOString(),
    expiresAt: new Date(r.expires_at).toISOString(),
    usedBy: r.used_by,
    status: r.used_at ? "used" : r.revoked_at ? "revoked" : new Date(r.expires_at).getTime() <= now ? "expired" : "unused",
  }));
}

export async function revokeInvite(code: string): Promise<boolean> {
  const result = await query("UPDATE invite_codes SET revoked_at = now() WHERE code = $1 AND used_at IS NULL AND revoked_at IS NULL", [code]);
  return (result.rowCount ?? 0) > 0;
}

/* ------------------------------------------------------------------ */
/* The gate in front of POST /api/v1/auth/register                      */
/* ------------------------------------------------------------------ */

export const betaGate: RequestHandler = (req, res, next) => {
  if (!inviteRequired()) return next();
  const cookies = (req as unknown as { cookies?: Record<string, string> }).cookies;
  const code = normalizeInviteCode(String(cookies?.[INVITE_COOKIE] ?? ""));
  res.append("Set-Cookie", `${INVITE_COOKIE}=; Path=${COOKIE_PATH}; Max-Age=0; HttpOnly; SameSite=Lax${isProd ? "; Secure" : ""}`);
  if (!code) return next(new HttpError(403, "Sign-up is by invitation during the beta. Enter your invite code first.", "invite_required"));

  claimInvite(code)
    .then((claimed) => {
      if (!claimed) return next(new HttpError(403, "That invite code is not valid any more.", "invite_invalid"));
      const body = req.body as { email?: unknown } | undefined;
      const email = typeof body?.email === "string" ? body.email.trim() : "";
      res.on("finish", () => {
        const work = res.statusCode >= 200 && res.statusCode < 300 ? markInviteUsed(code, email) : releaseInvite(code);
        void work.catch(() => undefined);
      });
      next();
    })
    .catch(next);
};

/* ------------------------------------------------------------------ */
/* Public routes                                                        */
/* ------------------------------------------------------------------ */

const checkBody = z.object({ code: z.string().min(4).max(40) }).strict();

invitesRouter.get(
  "/required",
  asyncHandler(async (_req, res) => {
    res.json({ required: inviteRequired() });
  }),
);

invitesRouter.post(
  "/check",
  writeLimiter,
  validate(checkBody),
  asyncHandler(async (req, res) => {
    if (!inviteRequired()) {
      res.json({ ok: true, required: false });
      return;
    }
    const code = normalizeInviteCode(getBody<z.infer<typeof checkBody>>(req).code);
    if (!code || !(await inviteIsValid(code))) throw new HttpError(400, "That invite code is not valid. Check it and try again.", "invite_invalid");
    res.cookie(INVITE_COOKIE, code, { httpOnly: true, sameSite: "lax", secure: isProd, maxAge: COOKIE_MINUTES * 60_000, path: COOKIE_PATH });
    res.json({ ok: true, required: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Admin routes                                                         */
/* ------------------------------------------------------------------ */

adminInvitesRouter.use(requireAuth, requireAdmin, requirePermission("system.manage"));

const createBody = z
  .object({ count: z.number().int().min(1).max(50), note: z.string().trim().max(80).optional(), days: z.number().int().min(1).max(90).default(14) })
  .strict();
const codeParams = z.object({ code: z.string().regex(/^EMTS-[A-Z2-9]{4}-[A-Z2-9]{4}$/) });

adminInvitesRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json({ required: inviteRequired(), items: await listInvites() });
  }),
);

adminInvitesRouter.post(
  "/",
  writeLimiter,
  validate(createBody),
  asyncHandler(async (req, res) => {
    const body = getBody<z.infer<typeof createBody>>(req);
    const codes = await createInvites(req.auth!.userId, body.count, body.note || null, body.days);
    await recordAudit(req, { action: "admin.invites_created", targetType: "invite", targetId: "batch", metadata: { count: codes.length, days: body.days } });
    res.status(201).json({ codes });
  }),
);

adminInvitesRouter.post(
  "/:code/revoke",
  writeLimiter,
  validate(codeParams, "params"),
  asyncHandler(async (req, res) => {
    const { code } = getParams<z.infer<typeof codeParams>>(req);
    if (!(await revokeInvite(code))) throw new HttpError(404, "That code cannot be revoked (it may be used already).", "not_found");
    await recordAudit(req, { action: "admin.invite_revoked", targetType: "invite", targetId: code, metadata: {} });
    res.json({ revoked: true });
  }),
);

// File: server/src/modules/invites/invites.ts
// End of file