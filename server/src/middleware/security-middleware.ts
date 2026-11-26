/**
 * File: server/src/middleware/security-middleware.ts
 * Purpose: All HTTP-level protection for E Marks the Spot: security headers (helmet), CORS allow-list, origin guard (CSRF defence),
 *          rate limiters, request ids, validation (zod), error handling, authentication, ranked-admin authorisation
 *          (requireAdmin / requireMinRank / requirePermission) and audit logging.
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: Authentication loads role and rank from the DATABASE on every request (never trust claims in the token).
 *          Admin actions must: (1) require auth, (2) require a permission, (3) check canActOnRank(actorRank, targetRank),
 *          (4) call recordAudit(). Do not skip any of the four. Error responses must never leak stack traces or SQL.
 */
import crypto from "node:crypto";
import net from "node:net";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { ZodError, type ZodTypeAny } from "zod";
import type { Application, ErrorRequestHandler, Request, RequestHandler, Response } from "express";
import { corsOrigins, env, isProd, logger } from "../config/config";
import { query } from "../db/database";
import { isUuid, verifyAccessToken } from "../security/security-core";

/* ------------------------------------------------------------------ */
/* Types                                                                */
/* ------------------------------------------------------------------ */

export interface AuthContext {
  userId: string;
  roleId: number;
  roleName: string;
  rank: number;
  isAdmin: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId?: string;
      auth?: AuthContext;
    }
  }
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string = "error",
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/** Wraps an async route so rejected promises reach the error handler (Express 4 does not do this itself). */
export function asyncHandler(fn: (req: Request, res: Response, next: Parameters<RequestHandler>[2]) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

/* ------------------------------------------------------------------ */
/* Request id, origin guard, client header                              */
/* ------------------------------------------------------------------ */

export const requestIdMiddleware: RequestHandler = (req, res, next) => {
  const incoming = req.header("x-request-id");
  const id = incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  req.requestId = id;
  res.setHeader("X-Request-Id", id);
  next();
};

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Blocks state-changing requests that come from a browser page on an origin we do not trust. */
export const originGuard: RequestHandler = (req, _res, next) => {
  const origin = req.header("origin");
  if (origin && UNSAFE_METHODS.has(req.method) && !corsOrigins.includes(origin.replace(/\/$/, ""))) {
    return next(new HttpError(403, "Origin not allowed", "origin_not_allowed"));
  }
  next();
};

/** Requires X-Emts-Client: web | mobile. A custom header cannot be sent cross-site without a CORS pre-flight, which blocks CSRF. */
export const requireClientHeader: RequestHandler = (req, _res, next) => {
  const value = req.header("x-emts-client");
  if (value !== "web" && value !== "mobile") {
    return next(new HttpError(400, "Missing or invalid X-Emts-Client header", "bad_client"));
  }
  next();
};

/* ------------------------------------------------------------------ */
/* Rate limiting (in-memory store: use a shared store such as Redis     */
/* when running more than one server instance)                          */
/* ------------------------------------------------------------------ */

function makeLimiter(windowMs: number, limit: number): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: { code: "rate_limited", message: "Too many requests. Please slow down and try again shortly." } },
  });
}

export const globalLimiter = makeLimiter(15 * 60 * 1000, 600);
export const authLimiter = makeLimiter(15 * 60 * 1000, 20);
export const writeLimiter = makeLimiter(60 * 1000, 60);

/* ------------------------------------------------------------------ */
/* applySecurity: call once, first, in app.ts                           */
/* ------------------------------------------------------------------ */

export function applySecurity(app: Application): void {
  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY);
  app.use(requestIdMiddleware);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: "same-site" },
      referrerPolicy: { policy: "no-referrer" },
      hsts: isProd ? { maxAge: 31_536_000, includeSubDomains: true, preload: true } : false,
    }),
  );

  app.use(
    cors({
      origin(origin, callback) {
        // Requests without an Origin header (mobile apps, curl, server-to-server) are allowed through CORS;
        // they are still protected by token authentication and rate limits.
        if (!origin) return callback(null, true);
        callback(null, corsOrigins.includes(origin.replace(/\/$/, "")));
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Emts-Client", "X-Request-Id"],
      exposedHeaders: ["X-Request-Id", "RateLimit", "RateLimit-Policy"],
      maxAge: 600,
    }),
  );

  app.use(originGuard);
}

/* ------------------------------------------------------------------ */
/* Validation                                                           */
/* ------------------------------------------------------------------ */

/** Validates req[source] with a zod schema and replaces it with the parsed (typed, trimmed, stripped) result. */
export function validate(schema: ZodTypeAny, source: "body" | "query" | "params" = "body"): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return next(result.error);
    (req as unknown as Record<string, unknown>)[source] = result.data;
    next();
  };
}

/* ------------------------------------------------------------------ */
/* Error handling                                                       */
/* ------------------------------------------------------------------ */

function sendError(res: Response, requestId: string | undefined, status: number, code: string, message: string, details?: unknown): void {
  res.status(status).json({ error: { code, message, requestId, ...(details ? { details } : {}) } });
}

export const notFoundHandler: RequestHandler = (req, res) => {
  sendError(res, req.requestId, 404, "not_found", "That endpoint does not exist.");
};

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    return sendError(res, req.requestId, 400, "validation_error", "Some fields are invalid.", details);
  }

  if (err instanceof HttpError) {
    return sendError(res, req.requestId, err.status, err.code, err.message, err.details);
  }

  // Body-parser and similar libraries attach a numeric status (413 too large, 400 bad JSON).
  const status = typeof err?.status === "number" ? err.status : undefined;
  if (status && status >= 400 && status < 500) {
    const message = status === 413 ? "Request body is too large." : "The request could not be processed.";
    return sendError(res, req.requestId, status, "bad_request", message);
  }

  logger.error({ err, requestId: req.requestId, path: req.path, method: req.method }, "Unhandled error");
  sendError(res, req.requestId, 500, "internal_error", "Something went wrong on our side. Please try again.");
};

/* ------------------------------------------------------------------ */
/* Authentication and authorisation                                     */
/* ------------------------------------------------------------------ */

interface AuthRow {
  id: string;
  status: string;
  role_id: number;
  role_name: string;
  rank: number;
  is_admin: boolean;
}

async function loadAuthContext(req: Request): Promise<AuthContext | null> {
  const header = req.header("authorization");
  if (!header || !header.startsWith("Bearer ")) return null;

  const claims = verifyAccessToken(header.slice(7).trim());
  if (!claims || !isUuid(claims.userId)) return null;

  const result = await query<AuthRow>(
    `SELECT u.id, u.status, u.role_id, r.name AS role_name, r.rank, r.is_admin
       FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.id = $1`,
    [claims.userId],
  );
  const row = result.rows[0];
  if (!row || row.status !== "active") return null;

  return { userId: row.id, roleId: row.role_id, roleName: row.role_name, rank: row.rank, isAdmin: row.is_admin };
}

/** The request must carry a valid access token for an ACTIVE user. Sets req.auth. */
export const requireAuth: RequestHandler = asyncHandler(async (req, _res, next) => {
  const ctx = await loadAuthContext(req);
  if (!ctx) throw new HttpError(401, "Authentication required.", "unauthenticated");
  req.auth = ctx;
  next();
});

/** Like requireAuth but anonymous visitors are allowed. req.auth is set only when a valid token is present. */
export const optionalAuth: RequestHandler = asyncHandler(async (req, _res, next) => {
  const ctx = await loadAuthContext(req);
  if (ctx) req.auth = ctx;
  next();
});

function requireAuthContext(req: Request): AuthContext {
  if (!req.auth) throw new HttpError(401, "Authentication required.", "unauthenticated");
  return req.auth;
}

/** Any admin level (support and above). Use after requireAuth. */
export const requireAdmin: RequestHandler = (req, _res, next) => {
  try {
    if (!requireAuthContext(req).isAdmin) throw new HttpError(403, "Admin access required.", "forbidden");
    next();
  } catch (err) {
    next(err);
  }
};

/** Admin rank at or above minRank (support 30, moderator 50, admin 80, super_admin 100). Use after requireAuth. */
export function requireMinRank(minRank: number): RequestHandler {
  return (req, _res, next) => {
    try {
      const ctx = requireAuthContext(req);
      if (!ctx.isAdmin || ctx.rank < minRank) throw new HttpError(403, "Your admin level is not high enough for this action.", "forbidden");
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** The caller's role must hold the named permission (see permissions table). Use after requireAuth. */
export function requirePermission(code: string): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const ctx = requireAuthContext(req);
    const result = await query(
      `SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
        WHERE rp.role_id = $1 AND p.code = $2 LIMIT 1`,
      [ctx.roleId, code],
    );
    if (!result.rowCount) throw new HttpError(403, "You do not have permission to do this.", "forbidden");
    next();
  });
}

/** An actor may only act on users with a STRICTLY lower rank (nobody can act on peers or superiors). */
export function canActOnRank(actorRank: number, targetRank: number): boolean {
  return actorRank > targetRank;
}

/* ------------------------------------------------------------------ */
/* Audit log                                                            */
/* ------------------------------------------------------------------ */

export interface AuditEntry {
  action: string;
  actorId?: string;
  actorRole?: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Appends a row to audit_logs. A failure to write is logged but does not break the user's request.
 * Never put passwords, tokens or full personal data in metadata.
 */
export async function recordAudit(req: Request, entry: AuditEntry): Promise<void> {
  try {
    const ip = req.ip && net.isIP(req.ip) ? req.ip : null;
    await query(
      `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, metadata, ip, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        entry.actorId ?? req.auth?.userId ?? null,
        entry.actorRole ?? req.auth?.roleName ?? null,
        entry.action,
        entry.targetType ?? null,
        entry.targetId ?? null,
        JSON.stringify(entry.metadata ?? {}),
        ip,
        req.requestId ?? null,
      ],
    );
  } catch (err) {
    logger.error({ err, action: entry.action }, "Failed to write audit log");
  }
}

// File: server/src/middleware/security-middleware.ts
// End of file