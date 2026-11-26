/**
 * File: server/src/modules/auth/auth.ts
 * Purpose: Authentication API for E Marks the Spot: register, login, refresh (rotating tokens with reuse detection),
 *          logout, logout-all, change-password and "me". Mounted at /api/v1/auth in app.ts.
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: Web clients get the refresh token in an httpOnly cookie (emts_rt). Mobile clients (header X-Emts-Client: mobile)
 *          get it in the JSON body and send it back in the body. Refresh tokens ROTATE on every use; presenting an already-used
 *          token revokes the whole token family (theft detection). Login errors are deliberately generic (no account enumeration).
 *          Do not change these behaviours without understanding the threat they cover.
 *          TODO (high priority): mandatory TOTP two-factor for admin accounts (users.totp_secret_enc / totp_enabled already exist).
 */
import net from "node:net";
import crypto from "node:crypto";
import { Router, type CookieOptions, type Request, type Response } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { env, isProd } from "../../config/config";
import { query, withTransaction } from "../../db/database";
import {
  burnPasswordCheck,
  checkPasswordPolicy,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  sanitizeUserText,
  signAccessToken,
  verifyPassword,
} from "../../security/security-core";
import {
  HttpError,
  asyncHandler,
  authLimiter,
  recordAudit,
  requireAuth,
  requireClientHeader,
  validate,
} from "../../middleware/security-middleware";

export const authRouter = Router();

const COOKIE_NAME = "emts_rt";
const COOKIE_PATH = "/api/v1/auth";
const GENERIC_LOGIN_ERROR = "Invalid credentials, or the account is temporarily locked.";

// Auth responses contain tokens: never let browsers or proxies cache them.
authRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const registerSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    username: z.string().trim().regex(/^[A-Za-z0-9_]{3,30}$/, "Username must be 3-30 characters: letters, numbers and underscores only."),
    displayName: z.string().trim().min(1).max(60),
    password: z.string().min(10).max(128),
  })
  .strict();

const loginSchema = z
  .object({
    identifier: z.string().trim().min(3).max(254),
    password: z.string().min(1).max(128),
  })
  .strict();

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(10).max(128),
  })
  .strict();

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

interface UserRow {
  id: string;
  email: string;
  username: string;
  display_name: string;
  status: string;
  role_name: string;
  is_admin: boolean;
}

interface LoginRow extends UserRow {
  password_hash: string;
  failed_login_count: number;
  locked_until: Date | null;
}

const USER_COLUMNS = `u.id, u.email, u.username, u.display_name, u.status, r.name AS role_name, r.is_admin`;

function toUser(row: UserRow) {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    displayName: row.display_name,
    role: row.role_name,
    isAdmin: row.is_admin,
  };
}

function isMobileClient(req: Request): boolean {
  return req.header("x-emts-client") === "mobile";
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "23505";
}

function cookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: "strict",
    path: COOKIE_PATH,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, {
    path: COOKIE_PATH,
    httpOnly: true,
    secure: isProd,
    sameSite: "strict",
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  });
}

/** Inserts a new refresh token row (hash only) and returns the raw token to hand to the client. */
async function startSession(client: PoolClient, req: Request, userId: string, familyId?: string) {
  const refreshToken = generateOpaqueToken();
  const family = familyId ?? crypto.randomUUID();
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  const ip = req.ip && net.isIP(req.ip) ? req.ip : null;

  const inserted = await client.query<{ id: string }>(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, user_agent, ip)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, family, hashToken(refreshToken), expiresAt, (req.header("user-agent") ?? "").slice(0, 300), ip],
  );
  return { refreshToken, tokenId: inserted.rows[0]!.id, familyId: family };
}

function respondWithSession(req: Request, res: Response, status: number, refreshToken: string, user: ReturnType<typeof toUser>): void {
  const mobile = isMobileClient(req);
  if (!mobile) res.cookie(COOKIE_NAME, refreshToken, cookieOptions());
  res.status(status).json({
    accessToken: signAccessToken(user.id),
    tokenType: "Bearer",
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    ...(mobile ? { refreshToken } : {}),
    user,
  });
}

function readRefreshToken(req: Request): string | null {
  const raw = isMobileClient(req) ? (req.body as { refreshToken?: unknown } | undefined)?.refreshToken : (req.cookies as Record<string, unknown> | undefined)?.[COOKIE_NAME];
  return typeof raw === "string" && raw.length >= 20 && raw.length <= 200 ? raw : null;
}

/* ------------------------------------------------------------------ */
/* POST /register                                                       */
/* ------------------------------------------------------------------ */

authRouter.post(
  "/register",
  authLimiter,
  validate(registerSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof registerSchema>;

    const policyError = checkPasswordPolicy(body.password, { email: body.email, username: body.username });
    if (policyError) throw new HttpError(400, policyError, "weak_password");

    const passwordHash = await hashPassword(body.password);
    const displayName = sanitizeUserText(body.displayName, 60);
    if (!displayName) throw new HttpError(400, "Display name cannot be empty.", "validation_error");

    try {
      const result = await withTransaction(async (client) => {
        const role = await client.query<{ id: number }>("SELECT id FROM roles WHERE name = 'user'");
        const roleId = role.rows[0]?.id;
        if (!roleId) throw new HttpError(500, "Server is not initialised. Run the migrations.", "not_initialised");

        const created = await client.query<{ id: string }>(
          `INSERT INTO users (email, username, display_name, password_hash, role_id)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [body.email, body.username, displayName, passwordHash, roleId],
        );
        const userId = created.rows[0]!.id;

        const userResult = await client.query<UserRow>(
          `SELECT ${USER_COLUMNS} FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
          [userId],
        );
        const session = await startSession(client, req, userId);
        return { user: toUser(userResult.rows[0]!), session };
      });

      respondWithSession(req, res, 201, result.session.refreshToken, result.user);
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, "That email or username is already in use.", "conflict");
      throw err;
    }
  }),
);

/* ------------------------------------------------------------------ */
/* POST /login                                                          */
/* ------------------------------------------------------------------ */

authRouter.post(
  "/login",
  authLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof loginSchema>;

    const found = await query<LoginRow>(
      `SELECT ${USER_COLUMNS}, u.password_hash, u.failed_login_count, u.locked_until
         FROM users u JOIN roles r ON r.id = u.role_id
        WHERE u.email = $1 OR u.username = $1
        LIMIT 1`,
      [body.identifier],
    );
    const row = found.rows[0];

    // Unknown account, or locked account: spend the same time as a real check and return the same generic error.
    if (!row || (row.locked_until && row.locked_until > new Date())) {
      await burnPasswordCheck(body.password);
      throw new HttpError(401, GENERIC_LOGIN_ERROR, "invalid_credentials");
    }

    const passwordOk = await verifyPassword(row.password_hash, body.password);
    if (!passwordOk) {
      await query(
        `UPDATE users
            SET failed_login_count = failed_login_count + 1,
                locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3::int) ELSE locked_until END
          WHERE id = $1`,
        [row.id, env.MAX_FAILED_LOGINS, env.LOCKOUT_MINUTES],
      );
      throw new HttpError(401, GENERIC_LOGIN_ERROR, "invalid_credentials");
    }

    // The password is proven correct, so it is safe to tell the owner why they cannot sign in.
    if (row.status !== "active") throw new HttpError(403, "This account is not active. Contact support.", "account_inactive");

    const session = await withTransaction(async (client) => {
      await client.query(`UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now() WHERE id = $1`, [row.id]);
      return startSession(client, req, row.id);
    });

    if (row.is_admin) {
      await recordAudit(req, { action: "admin.login", actorId: row.id, actorRole: row.role_name, targetType: "user", targetId: row.id });
    }
    respondWithSession(req, res, 200, session.refreshToken, toUser(row));
  }),
);

/* ------------------------------------------------------------------ */
/* POST /refresh  (rotation + reuse detection)                          */
/* ------------------------------------------------------------------ */

type RefreshOutcome =
  | { ok: true; refreshToken: string; user: ReturnType<typeof toUser> }
  | { ok: false; reason: "invalid" | "reuse" | "inactive" };

authRouter.post(
  "/refresh",
  authLimiter,
  requireClientHeader,
  asyncHandler(async (req, res) => {
    const token = readRefreshToken(req);
    if (!token) throw new HttpError(401, "Session expired. Please sign in again.", "invalid_session");

    const outcome = await withTransaction<RefreshOutcome>(async (client) => {
      const found = await client.query<{
        id: string;
        user_id: string;
        family_id: string;
        expires_at: Date;
        revoked_at: Date | null;
      }>(
        `SELECT id, user_id, family_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
        [hashToken(token)],
      );
      const current = found.rows[0];
      if (!current) return { ok: false, reason: "invalid" };

      // Reuse of an already-rotated token means it may have been stolen: kill the entire family.
      if (current.revoked_at) {
        await client.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, [current.family_id]);
        return { ok: false, reason: "reuse" };
      }
      if (current.expires_at <= new Date()) return { ok: false, reason: "invalid" };

      const userResult = await client.query<UserRow>(
        `SELECT ${USER_COLUMNS} FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
        [current.user_id],
      );
      const user = userResult.rows[0];
      if (!user || user.status !== "active") {
        await client.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, [current.family_id]);
        return { ok: false, reason: "inactive" };
      }

      const next = await startSession(client, req, current.user_id, current.family_id);
      await client.query(`UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1`, [current.id, next.tokenId]);
      return { ok: true, refreshToken: next.refreshToken, user: toUser(user) };
    });

    if (!outcome.ok) {
      clearRefreshCookie(res);
      if (outcome.reason === "reuse") {
        await recordAudit(req, { action: "auth.refresh_reuse_detected", metadata: { note: "token family revoked" } });
      }
      throw new HttpError(401, "Session expired. Please sign in again.", "invalid_session");
    }

    respondWithSession(req, res, 200, outcome.refreshToken, outcome.user);
  }),
);

/* ------------------------------------------------------------------ */
/* POST /logout and /logout-all                                         */
/* ------------------------------------------------------------------ */

authRouter.post(
  "/logout",
  requireClientHeader,
  asyncHandler(async (req, res) => {
    const token = readRefreshToken(req);
    if (token) {
      await query(
        `UPDATE refresh_tokens SET revoked_at = now()
          WHERE revoked_at IS NULL
            AND family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)`,
        [hashToken(token)],
      );
    }
    clearRefreshCookie(res);
    res.status(204).end();
  }),
);

authRouter.post(
  "/logout-all",
  requireAuth,
  requireClientHeader,
  asyncHandler(async (req, res) => {
    await query(`UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [req.auth!.userId]);
    await recordAudit(req, { action: "auth.logout_all", targetType: "user", targetId: req.auth!.userId });
    clearRefreshCookie(res);
    res.status(204).end();
  }),
);

/* ------------------------------------------------------------------ */
/* POST /change-password                                                */
/* ------------------------------------------------------------------ */

authRouter.post(
  "/change-password",
  authLimiter,
  requireAuth,
  requireClientHeader,
  validate(changePasswordSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof changePasswordSchema>;
    const userId = req.auth!.userId;

    const found = await query<{ password_hash: string; email: string; username: string }>(
      "SELECT password_hash, email, username FROM users WHERE id = $1",
      [userId],
    );
    const row = found.rows[0];
    if (!row) throw new HttpError(401, "Authentication required.", "unauthenticated");

    if (!(await verifyPassword(row.password_hash, body.currentPassword))) {
      throw new HttpError(400, "Current password is incorrect.", "invalid_credentials");
    }
    const policyError = checkPasswordPolicy(body.newPassword, { email: row.email, username: row.username });
    if (policyError) throw new HttpError(400, policyError, "weak_password");

    const newHash = await hashPassword(body.newPassword);
    const session = await withTransaction(async (client) => {
      await client.query("UPDATE users SET password_hash = $2 WHERE id = $1", [userId, newHash]);
      // A password change ends every other session; the caller gets a brand new one.
      await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
      return startSession(client, req, userId);
    });
    await recordAudit(req, { action: "auth.password_changed", targetType: "user", targetId: userId });

    const userResult = await query<UserRow>(
      `SELECT ${USER_COLUMNS} FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
      [userId],
    );
    respondWithSession(req, res, 200, session.refreshToken, toUser(userResult.rows[0]!));
  }),
);

/* ------------------------------------------------------------------ */
/* GET /me                                                              */
/* ------------------------------------------------------------------ */

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query<UserRow>(
      `SELECT ${USER_COLUMNS} FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
      [req.auth!.userId],
    );
    const row = result.rows[0];
    if (!row) throw new HttpError(401, "Authentication required.", "unauthenticated");
    res.json({ user: toUser(row) });
  }),
);

// File: server/src/modules/auth/auth.ts
// End of file