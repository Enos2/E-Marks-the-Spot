/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/auth/auth.ts
 * STATUS: UPDATED FILE - adds two-factor login (TOTP + backup codes, mandatory for admins), email verification, forgot/reset password,
 *         and a 2FA check when changing the password. Register, login, refresh, logout and "me" keep working as before.
 *
 * PURPOSE:
 *   Authentication API for E Marks the Spot. Mounted at /api/v1/auth.
 *
 * DETAILED EXPLANATION:
 *   ACCOUNTS AND SESSIONS
 *     POST /register          create an account (private by default), sign in, and send a "verify your email" message
 *     POST /login             {identifier (email or username), password, otp?}  -> access token + refresh token
 *     POST /refresh           rotating refresh tokens with reuse (theft) detection        POST /logout, /logout-all   end sessions
 *     POST /change-password   needs the current password (and a 2FA code if 2FA is on); ends all other sessions     GET /me
 *   EMAIL AND PASSWORD RECOVERY
 *     POST /verify-email      {token} from the emailed link          POST /resend-verification   (signed in; at most 1 per 2 minutes)
 *     POST /forgot-password   {email} - ALWAYS answers "if that email has an account we sent a link" (no account enumeration);
 *                             the work happens in the background so response time reveals nothing
 *     POST /reset-password    {token, newPassword} - single-use token valid 1 hour; ends all sessions and unlocks the account
 *   TWO-FACTOR LOGIN (authenticator app such as Google Authenticator, Authy, Microsoft Authenticator)
 *     GET  /2fa/status        is it on, how many backup codes are left
 *     POST /2fa/setup         creates a secret and returns the otpauth:// link to show as a QR code (not active yet)
 *     POST /2fa/enable        {code} confirms the first code, switches 2FA on and returns 8 single-use BACKUP CODES (shown once)
 *     POST /2fa/disable       {password, otp} (refused for admin accounts while ADMIN_REQUIRE_2FA=true)
 *     POST /2fa/recovery-codes {password, otp} makes a new set of backup codes
 *   HOW LOGIN WITH 2FA WORKS: after the password is correct, an account with 2FA answers 403 "two_factor_required"; the app then asks for the
 *   6-digit code (or a backup code) and calls /login again with "otp". Wrong codes count as failed attempts, so the account lockout also stops
 *   code guessing. A used code can never be used again (replay protection).
 *   ADMIN RULE (ADMIN_REQUIRE_2FA=true, the default): an admin account WITHOUT 2FA cannot sign in. /login answers 403 "two_factor_setup_required"
 *   with a 10-minute "setupToken" that works ONLY for /2fa/setup and /2fa/enable. After enabling, the admin signs in normally with a code.
 *   Existing admin sessions without 2FA are ended at the next refresh.
 *   TOKENS: web = refresh token in an httpOnly cookie (emts_rt); mobile (header X-Emts-Client: mobile) = refresh token in the JSON body.
 *   Refresh tokens ROTATE on every use; presenting an already-used one ends the whole token family (theft detection).
 *
 * CONNECTS TO: security-core (hashing, tokens, encryption), security/totp.ts, lib/mailer.ts, security-middleware, tables users / user_tokens / refresh_tokens.
 *
 * AI NOTE: Login errors are deliberately generic (no account enumeration). Never log passwords, tokens or codes. 2FA secrets are stored ENCRYPTED
 *          (encryptField). The setup token has its own audience so it can never be used as an access token. Do not weaken these rules.
 */
import net from "node:net";
import crypto from "node:crypto";
import { Router, type CookieOptions, type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import type { PoolClient } from "pg";
import { z } from "zod";
import { env, isProd, logger } from "../../config/config";
import { query, withTransaction } from "../../db/database";
import {
  burnPasswordCheck,
  checkPasswordPolicy,
  decryptField,
  encryptField,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  isUuid,
  sanitizeUserText,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
} from "../../security/security-core";
import { generateRecoveryCodes, generateTotpSecret, matchRecoveryCode, otpauthUri, verifyTotp } from "../../security/totp";
import { sendPasswordResetEmail, sendVerificationEmail } from "../../lib/mailer";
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
const SETUP_AUDIENCE = "emarksthespot-2fa-setup";
const SETUP_TTL_SECONDS = 600;
const RESET_TTL_MINUTES = 60;
const VERIFY_TTL_MINUTES = 60 * 24 * 3;

// Auth responses contain tokens: never let browsers or proxies cache them.
authRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const otpField = z.string().trim().min(6).max(20);

const registerSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    username: z.string().trim().regex(/^[A-Za-z0-9_]{3,30}$/, "Username must be 3-30 characters: letters, numbers and underscores only."),
    displayName: z.string().trim().min(1).max(60),
    password: z.string().min(10).max(128),
  })
  .strict();

const loginSchema = z
  .object({ identifier: z.string().trim().min(3).max(254), password: z.string().min(1).max(128), otp: otpField.optional() })
  .strict();

const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().min(10).max(128), otp: otpField.optional() })
  .strict();

const tokenSchema = z.object({ token: z.string().min(20).max(200) }).strict();
const forgotSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict();
const resetSchema = z.object({ token: z.string().min(20).max(200), newPassword: z.string().min(10).max(128) }).strict();
const setupSchema = z.object({ setupToken: z.string().min(20).max(1000).optional() }).strict();
const enableSchema = z.object({ code: z.string().trim().min(6).max(8), setupToken: z.string().min(20).max(1000).optional() }).strict();
const reauthSchema = z.object({ password: z.string().min(1).max(128), otp: otpField }).strict();

/* ------------------------------------------------------------------ */
/* Types and small helpers                                              */
/* ------------------------------------------------------------------ */

interface UserRow {
  id: string;
  email: string;
  username: string;
  display_name: string;
  status: string;
  role_name: string;
  is_admin: boolean;
  email_verified: boolean;
  totp_enabled: boolean;
}

interface OtpFields {
  id: string;
  totp_secret_enc: string | null;
  totp_last_step: string | null; // BIGINT arrives as text
  totp_recovery_hashes: string[] | null;
}

interface LoginRow extends UserRow, OtpFields {
  password_hash: string;
  failed_login_count: number;
  locked_until: Date | null;
}

const USER_COLUMNS = `u.id, u.email, u.username, u.display_name, u.status, r.name AS role_name, r.is_admin,
  (u.email_verified_at IS NOT NULL) AS email_verified, u.totp_enabled`;

const OTP_COLUMNS = "u.totp_secret_enc, u.totp_last_step, u.totp_recovery_hashes";

function toUser(row: UserRow) {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    displayName: row.display_name,
    role: row.role_name,
    isAdmin: row.is_admin,
    emailVerified: row.email_verified,
    twoFactorEnabled: row.totp_enabled,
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
  const raw = isMobileClient(req)
    ? (req.body as { refreshToken?: unknown } | undefined)?.refreshToken
    : (req.cookies as Record<string, unknown> | undefined)?.[COOKIE_NAME];
  return typeof raw === "string" && raw.length >= 20 && raw.length <= 200 ? raw : null;
}

/** Makes a single-use emailed token (only its hash is stored) and invalidates older unused tokens of the same kind. */
async function createUserToken(userId: string, purpose: "email_verify" | "password_reset", ttlMinutes: number): Promise<string> {
  const token = generateOpaqueToken();
  await withTransaction(async (client) => {
    await client.query("UPDATE user_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL", [userId, purpose]);
    await client.query(
      "INSERT INTO user_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, $2, $3, now() + make_interval(mins => $4::int))",
      [userId, purpose, hashToken(token), ttlMinutes],
    );
  });
  return token;
}

async function registerFailedLogin(userId: string): Promise<void> {
  await query(
    `UPDATE users
        SET failed_login_count = failed_login_count + 1,
            locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3::int) ELSE locked_until END
      WHERE id = $1`,
    [userId, env.MAX_FAILED_LOGINS, env.LOCKOUT_MINUTES],
  );
}

/* ------------------------------------------------------------------ */
/* Two-factor helpers                                                   */
/* ------------------------------------------------------------------ */

function signSetupToken(userId: string): string {
  return jwt.sign({ purpose: "2fa_setup" }, env.JWT_ACCESS_SECRET, {
    algorithm: "HS256",
    subject: userId,
    issuer: env.JWT_ISSUER,
    audience: SETUP_AUDIENCE,
    expiresIn: SETUP_TTL_SECONDS,
  });
}

function verifySetupToken(token: string): string | null {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ["HS256"], issuer: env.JWT_ISSUER, audience: SETUP_AUDIENCE });
    if (typeof decoded === "string" || typeof decoded.sub !== "string" || decoded["purpose"] !== "2fa_setup") return null;
    return decoded.sub;
  } catch {
    return null;
  }
}

/** Who is setting up 2FA: a signed-in user (Bearer access token) OR an admin holding a setup token from /login. */
async function twoFactorUserId(req: Request): Promise<string> {
  let userId: string | null = null;
  const header = req.header("authorization");
  if (header?.startsWith("Bearer ")) userId = verifyAccessToken(header.slice(7).trim())?.userId ?? null;
  if (!userId) {
    const setupToken = (req.body as { setupToken?: unknown } | undefined)?.setupToken;
    if (typeof setupToken === "string") userId = verifySetupToken(setupToken);
  }
  if (!userId || !isUuid(userId)) throw new HttpError(401, "Authentication required.", "unauthenticated");
  const active = await query("SELECT 1 FROM users WHERE id = $1 AND status = 'active'", [userId]);
  if (!active.rowCount) throw new HttpError(401, "Authentication required.", "unauthenticated");
  return userId;
}

/**
 * Checks a 6-digit authenticator code OR a backup code, and CONSUMES it (replay protection).
 * Returns true only when the code is valid and was not used before.
 */
async function checkOtp(row: OtpFields, otp: string): Promise<boolean> {
  const digits = otp.replace(/\s+/g, "");
  if (/^\d{6}$/.test(digits)) {
    if (!row.totp_secret_enc) return false;
    const lastStep = row.totp_last_step === null ? null : Number(row.totp_last_step);
    const result = verifyTotp(decryptField(row.totp_secret_enc), digits, lastStep);
    if (!result.ok || result.step === null) return false;
    const updated = await query(
      "UPDATE users SET totp_last_step = $2::bigint WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2::bigint)",
      [row.id, result.step],
    );
    return (updated.rowCount ?? 0) > 0;
  }

  const hashes = row.totp_recovery_hashes ?? [];
  const index = matchRecoveryCode(otp, hashes);
  if (index === -1) return false;
  const remaining = hashes.filter((_, i) => i !== index);
  const updated = await query("UPDATE users SET totp_recovery_hashes = $2::text[] WHERE id = $1 AND totp_recovery_hashes = $3::text[]", [
    row.id,
    remaining,
    hashes,
  ]);
  return (updated.rowCount ?? 0) > 0;
}

async function loadOtpRow(userId: string): Promise<OtpFields & { totp_enabled: boolean; password_hash: string; email: string; username: string }> {
  const result = await query<OtpFields & { totp_enabled: boolean; password_hash: string; email: string; username: string }>(
    `SELECT u.id, u.email, u.username, u.password_hash, u.totp_enabled, ${OTP_COLUMNS} FROM users u WHERE u.id = $1`,
    [userId],
  );
  const row = result.rows[0];
  if (!row) throw new HttpError(401, "Authentication required.", "unauthenticated");
  return row;
}

async function assertPasswordAndOtp(row: OtpFields & { password_hash: string }, password: string, otp: string): Promise<void> {
  if (!(await verifyPassword(row.password_hash, password))) throw new HttpError(400, "Your password is not correct.", "invalid_credentials");
  if (!(await checkOtp(row, otp))) throw new HttpError(400, "That code is not correct.", "invalid_otp");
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

      // Send the "verify your email" message in the background; a mail problem must never block sign-up.
      void (async () => {
        try {
          const token = await createUserToken(result.user.id, "email_verify", VERIFY_TTL_MINUTES);
          await sendVerificationEmail(body.email, displayName, token);
        } catch (err) {
          logger.warn({ err }, "Could not send the verification email");
        }
      })();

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
      `SELECT ${USER_COLUMNS}, u.password_hash, u.failed_login_count, u.locked_until, ${OTP_COLUMNS}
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
      await registerFailedLogin(row.id);
      throw new HttpError(401, GENERIC_LOGIN_ERROR, "invalid_credentials");
    }

    // The password is proven correct, so it is safe to tell the owner why they cannot sign in.
    if (row.status !== "active") throw new HttpError(403, "This account is not active. Contact support.", "account_inactive");

    if (row.totp_enabled) {
      if (!body.otp) throw new HttpError(403, "Enter the 6-digit code from your authenticator app.", "two_factor_required");
      if (!(await checkOtp(row, body.otp))) {
        await registerFailedLogin(row.id);
        throw new HttpError(401, "That code is not correct.", "invalid_otp");
      }
    } else if (row.is_admin && env.ADMIN_REQUIRE_2FA) {
      throw new HttpError(403, "Admin accounts must set up two-factor login before signing in.", "two_factor_setup_required", {
        setupToken: signSetupToken(row.id),
        expiresInSeconds: SETUP_TTL_SECONDS,
      });
    }

    const session = await withTransaction(async (client) => {
      await client.query("UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now() WHERE id = $1", [row.id]);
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
        "SELECT id, user_id, family_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE",
        [hashToken(token)],
      );
      const current = found.rows[0];
      if (!current) return { ok: false, reason: "invalid" };

      // Reuse of an already-rotated token means it may have been stolen: kill the entire family.
      if (current.revoked_at) {
        await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL", [current.family_id]);
        return { ok: false, reason: "reuse" };
      }
      if (current.expires_at <= new Date()) return { ok: false, reason: "invalid" };

      const userResult = await client.query<UserRow>(
        `SELECT ${USER_COLUMNS} FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
        [current.user_id],
      );
      const user = userResult.rows[0];
      // Admins must have 2FA: an old session of an admin without 2FA ends here.
      const adminWithoutTwoFactor = Boolean(user && user.is_admin && env.ADMIN_REQUIRE_2FA && !user.totp_enabled);
      if (!user || user.status !== "active" || adminWithoutTwoFactor) {
        await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL", [current.family_id]);
        return { ok: false, reason: "inactive" };
      }

      const next = await startSession(client, req, current.user_id, current.family_id);
      await client.query("UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1", [current.id, next.tokenId]);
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
    await query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [req.auth!.userId]);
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

    const row = await loadOtpRow(userId);
    if (!(await verifyPassword(row.password_hash, body.currentPassword))) {
      throw new HttpError(400, "Current password is incorrect.", "invalid_credentials");
    }
    if (row.totp_enabled) {
      if (!body.otp) throw new HttpError(403, "Enter the 6-digit code from your authenticator app.", "two_factor_required");
      if (!(await checkOtp(row, body.otp))) throw new HttpError(400, "That code is not correct.", "invalid_otp");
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
/* Email verification                                                   */
/* ------------------------------------------------------------------ */

authRouter.post(
  "/verify-email",
  authLimiter,
  validate(tokenSchema),
  asyncHandler(async (req, res) => {
    const { token } = req.body as z.infer<typeof tokenSchema>;
    const verified = await withTransaction(async (client) => {
      const used = await client.query<{ user_id: string }>(
        `UPDATE user_tokens SET used_at = now()
          WHERE token_hash = $1 AND purpose = 'email_verify' AND used_at IS NULL AND expires_at > now() RETURNING user_id`,
        [hashToken(token)],
      );
      const userId = used.rows[0]?.user_id;
      if (!userId) return false;
      await client.query("UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1", [userId]);
      return true;
    });
    if (!verified) throw new HttpError(400, "This link is invalid or has expired. Request a new one.", "invalid_token");
    res.json({ verified: true });
  }),
);

authRouter.post(
  "/resend-verification",
  authLimiter,
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const info = await query<{ email: string; display_name: string; verified: boolean; recent: boolean }>(
      `SELECT u.email, u.display_name, (u.email_verified_at IS NOT NULL) AS verified,
              EXISTS (SELECT 1 FROM user_tokens t WHERE t.user_id = u.id AND t.purpose = 'email_verify' AND t.created_at > now() - interval '2 minutes') AS recent
         FROM users u WHERE u.id = $1`,
      [userId],
    );
    const u = info.rows[0];
    if (!u) throw new HttpError(401, "Authentication required.", "unauthenticated");
    if (u.verified) return void res.status(204).end();
    if (u.recent) throw new HttpError(429, "A verification email was just sent. Please wait a couple of minutes.", "cooldown");

    const token = await createUserToken(userId, "email_verify", VERIFY_TTL_MINUTES);
    void sendVerificationEmail(u.email, u.display_name, token);
    res.status(202).json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Forgot / reset password                                              */
/* ------------------------------------------------------------------ */

authRouter.post(
  "/forgot-password",
  authLimiter,
  validate(forgotSchema),
  asyncHandler(async (req, res) => {
    const { email } = req.body as z.infer<typeof forgotSchema>;

    // Answer immediately and do the work in the background, so response time never reveals whether the email has an account.
    void (async () => {
      try {
        const found = await query<{ id: string; display_name: string; recent: number }>(
          `SELECT u.id, u.display_name,
                  (SELECT count(*)::int FROM user_tokens t WHERE t.user_id = u.id AND t.purpose = 'password_reset' AND t.created_at > now() - interval '1 hour') AS recent
             FROM users u WHERE u.email = $1 AND u.status = 'active'`,
          [email],
        );
        const u = found.rows[0];
        if (u && u.recent < 3) {
          const token = await createUserToken(u.id, "password_reset", RESET_TTL_MINUTES);
          await sendPasswordResetEmail(email, u.display_name, token);
        }
      } catch (err) {
        logger.warn({ err }, "Forgot-password processing failed");
      }
    })();

    res.status(202).json({ ok: true, message: "If that email has an account, we sent a reset link." });
  }),
);

authRouter.post(
  "/reset-password",
  authLimiter,
  validate(resetSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof resetSchema>;
    const tokenHash = hashToken(body.token);

    const found = await query<{ user_id: string; email: string; username: string }>(
      `SELECT t.user_id, u.email, u.username FROM user_tokens t JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = $1 AND t.purpose = 'password_reset' AND t.used_at IS NULL AND t.expires_at > now() AND u.status = 'active'`,
      [tokenHash],
    );
    const target = found.rows[0];
    if (!target) throw new HttpError(400, "This link is invalid or has expired. Request a new one.", "invalid_token");

    const policyError = checkPasswordPolicy(body.newPassword, { email: target.email, username: target.username });
    if (policyError) throw new HttpError(400, policyError, "weak_password");
    const newHash = await hashPassword(body.newPassword);

    const done = await withTransaction(async (client) => {
      // Consume the token atomically so the same link can never be used twice.
      const used = await client.query<{ user_id: string }>(
        "UPDATE user_tokens SET used_at = now() WHERE token_hash = $1 AND purpose = 'password_reset' AND used_at IS NULL AND expires_at > now() RETURNING user_id",
        [tokenHash],
      );
      const userId = used.rows[0]?.user_id;
      if (!userId) return false;
      await client.query("UPDATE users SET password_hash = $2, failed_login_count = 0, locked_until = NULL WHERE id = $1", [userId, newHash]);
      await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
      return true;
    });
    if (!done) throw new HttpError(400, "This link is invalid or has expired. Request a new one.", "invalid_token");

    await recordAudit(req, { action: "auth.password_reset", actorId: target.user_id, targetType: "user", targetId: target.user_id });
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Two-factor login                                                     */
/* ------------------------------------------------------------------ */

authRouter.get(
  "/2fa/status",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query<{ totp_enabled: boolean; codes: number }>(
      "SELECT totp_enabled, cardinality(totp_recovery_hashes) AS codes FROM users WHERE id = $1",
      [req.auth!.userId],
    );
    const row = result.rows[0];
    res.json({
      enabled: row?.totp_enabled ?? false,
      recoveryCodesLeft: row?.codes ?? 0,
      requiredForYou: req.auth!.isAdmin && env.ADMIN_REQUIRE_2FA,
    });
  }),
);

authRouter.post(
  "/2fa/setup",
  authLimiter,
  validate(setupSchema),
  asyncHandler(async (req, res) => {
    const userId = await twoFactorUserId(req);
    const found = await query<{ email: string; totp_enabled: boolean }>("SELECT email, totp_enabled FROM users WHERE id = $1", [userId]);
    const u = found.rows[0];
    if (!u) throw new HttpError(401, "Authentication required.", "unauthenticated");
    if (u.totp_enabled) throw new HttpError(409, "Two-factor login is already on.", "already_enabled");

    const secret = generateTotpSecret();
    await query("UPDATE users SET totp_secret_enc = $2, totp_last_step = NULL WHERE id = $1", [userId, encryptField(secret)]);
    res.json({ secret, otpauthUri: otpauthUri(u.email, secret), issuer: "E Marks the Spot", account: u.email });
  }),
);

authRouter.post(
  "/2fa/enable",
  authLimiter,
  validate(enableSchema),
  asyncHandler(async (req, res) => {
    const userId = await twoFactorUserId(req);
    const body = req.body as z.infer<typeof enableSchema>;
    const row = await loadOtpRow(userId);
    if (row.totp_enabled) throw new HttpError(409, "Two-factor login is already on.", "already_enabled");
    if (!row.totp_secret_enc) throw new HttpError(400, "Start the setup first.", "setup_required");

    const check = verifyTotp(decryptField(row.totp_secret_enc), body.code, null);
    if (!check.ok || check.step === null) throw new HttpError(400, "That code is not correct. Check the time on your phone and try again.", "invalid_otp");

    const codes = generateRecoveryCodes(8);
    await query("UPDATE users SET totp_enabled = TRUE, totp_last_step = $2::bigint, totp_recovery_hashes = $3::text[] WHERE id = $1", [
      userId,
      check.step,
      codes.hashes,
    ]);
    await recordAudit(req, { action: "auth.2fa_enabled", actorId: userId, targetType: "user", targetId: userId });
    res.json({
      enabled: true,
      recoveryCodes: codes.plain,
      note: "Save these backup codes somewhere safe. Each works once if you lose your phone. They are shown only now.",
    });
  }),
);

authRouter.post(
  "/2fa/disable",
  authLimiter,
  requireAuth,
  requireClientHeader,
  validate(reauthSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const body = req.body as z.infer<typeof reauthSchema>;
    const row = await loadOtpRow(userId);
    if (!row.totp_enabled) throw new HttpError(409, "Two-factor login is not on.", "not_enabled");
    if (req.auth!.isAdmin && env.ADMIN_REQUIRE_2FA) throw new HttpError(403, "Admin accounts must keep two-factor login on.", "forbidden");

    await assertPasswordAndOtp(row, body.password, body.otp);
    await query(
      "UPDATE users SET totp_enabled = FALSE, totp_secret_enc = NULL, totp_last_step = NULL, totp_recovery_hashes = '{}' WHERE id = $1",
      [userId],
    );
    await recordAudit(req, { action: "auth.2fa_disabled", targetType: "user", targetId: userId });
    res.status(204).end();
  }),
);

authRouter.post(
  "/2fa/recovery-codes",
  authLimiter,
  requireAuth,
  requireClientHeader,
  validate(reauthSchema),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const body = req.body as z.infer<typeof reauthSchema>;
    const row = await loadOtpRow(userId);
    if (!row.totp_enabled) throw new HttpError(409, "Two-factor login is not on.", "not_enabled");

    await assertPasswordAndOtp(row, body.password, body.otp);
    const codes = generateRecoveryCodes(8);
    await query("UPDATE users SET totp_recovery_hashes = $2::text[] WHERE id = $1", [userId, codes.hashes]);
    await recordAudit(req, { action: "auth.2fa_recovery_codes_regenerated", targetType: "user", targetId: userId });
    res.json({ recoveryCodes: codes.plain, note: "Your old backup codes no longer work. Save these somewhere safe." });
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