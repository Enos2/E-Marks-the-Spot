/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/api.ts
 * STATUS: UPDATED FILE - adds query-string support, proactive token refresh (before expiry), richer errors (details/setup token),
 *         and the new auth endpoints (2FA, email verification, forgot/reset password).
 *
 * PURPOSE:
 *   The ONLY place the website talks to the E Marks the Spot API. Handles the base URL, JSON requests, typed errors,
 *   the in-memory access token, and automatic silent refresh (the refresh token lives in an httpOnly cookie).
 *   Endpoint wrappers for every other module live in web/src/lib/endpoints.ts and all use apiRequest() from this file.
 *
 * DETAILED EXPLANATION:
 *   TOKENS: the access token lives in this module's memory only (15 minutes). The refresh token is an httpOnly cookie the browser sends itself.
 *   NEVER store tokens in localStorage/sessionStorage (an XSS bug would steal them).
 *   PROACTIVE REFRESH: before an authenticated request, if the access token expires within 30 seconds it is refreshed first. This matters
 *   because "optional auth" endpoints (public marks, nearby, search) treat an expired token as "not signed in" instead of answering 401,
 *   which would silently hide likes and private marks. Reactive refresh (retry once after a 401) still exists as a second safety net.
 *   SINGLE-FLIGHT REFRESH: simultaneous refreshes share ONE request, because the server rotates the refresh token on every use and a second
 *   parallel call would look like token theft.
 *   ERRORS: every failure becomes an ApiError {status, code, message, requestId, details}. Helpers: fieldIssues() (validation problems per field),
 *   setupToken() (returned with code "two_factor_setup_required" when an admin must set up 2FA before signing in).
 *   QUERY STRINGS: pass { query: { limit: 20, cursor } } to apiRequest(); undefined/null/empty values are dropped.
 *   AUTH FLOWS here: register, login (+ optional 2FA code), logout, logout-all, me, change password, verify email, resend verification,
 *   forgot password, reset password, 2FA status/setup/enable/disable/new backup codes.
 *
 * AI NOTE: Every request must send "X-Emts-Client: web" and credentials: "include" (the server's CSRF defence relies on this).
 *          Add endpoint wrappers for other modules in endpoints.ts, not here and never inside components.
 */

export const API_BASE: string = (import.meta.env.VITE_API_URL ?? "http://localhost:4000").replace(/\/+$/, "");
const API_PREFIX = `${API_BASE}/api/v1`;

/* ------------------------------------------------------------------ */
/* Types shared with the server's JSON responses                        */
/* ------------------------------------------------------------------ */

export interface ApiUser {
  id: string;
  email: string;
  username: string;
  displayName: string;
  role: string;
  isAdmin: boolean;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
}

export interface SessionResponse {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  user: ApiUser;
}

export interface RegisterInput {
  email: string;
  username: string;
  displayName: string;
  password: string;
}

export interface LoginInput {
  identifier: string;
  password: string;
  /** 6-digit authenticator code or a backup code (only when the account has 2FA). */
  otp?: string;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
  otp?: string;
}

export interface TwoFactorStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
  requiredForYou: boolean;
}

export interface TwoFactorSetup {
  secret: string;
  otpauthUri: string;
  issuer: string;
  account: string;
}

export interface TwoFactorEnabled {
  enabled: boolean;
  recoveryCodes: string[];
  note: string;
}

export interface FieldIssue {
  path: string;
  message: string;
}

/* ------------------------------------------------------------------ */
/* Errors                                                               */
/* ------------------------------------------------------------------ */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, requestId?: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }

  /** Per-field validation problems (code "validation_error"), or an empty list. */
  fieldIssues(): FieldIssue[] {
    return Array.isArray(this.details) ? (this.details as FieldIssue[]) : [];
  }

  /** The 10-minute token an admin needs to set up 2FA (code "two_factor_setup_required"), or null. */
  setupToken(): string | null {
    const d = this.details;
    if (d && typeof d === "object" && !Array.isArray(d)) {
      const token = (d as { setupToken?: unknown }).setupToken;
      return typeof token === "string" ? token : null;
    }
    return null;
  }
}

/** Turns any thrown value into a short, human-friendly message for the UI. */
export function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    const issues = err.fieldIssues();
    if (err.code === "validation_error" && issues.length > 0) return issues.map((d) => d.message).join(" ");
    return err.message;
  }
  return "Something unexpected happened. Please try again.";
}

/* ------------------------------------------------------------------ */
/* Access token (memory only) and session-lost notification             */
/* ------------------------------------------------------------------ */

let accessToken: string | null = null;
let accessTokenExpiresAt = 0;
let sessionLostHandler: (() => void) | null = null;
let refreshInFlight: Promise<SessionResponse | null> | null = null;

export function setAccessToken(token: string | null, expiresInSeconds?: number): void {
  accessToken = token;
  accessTokenExpiresAt = token && expiresInSeconds ? Date.now() + expiresInSeconds * 1000 : 0;
}

export function getAccessToken(): string | null {
  return accessToken;
}

/** The auth provider registers a callback here so the UI can return to the sign-in screen when a session dies. */
export function setSessionLostHandler(handler: (() => void) | null): void {
  sessionLostHandler = handler;
}

/* ------------------------------------------------------------------ */
/* Low-level request plumbing                                           */
/* ------------------------------------------------------------------ */

type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** When true, sends the access token and silently refreshes it (before expiry, or once after a 401). */
  auth?: boolean;
  /** Query-string values; undefined, null and empty strings are dropped. */
  query?: Record<string, QueryValue>;
  signal?: AbortSignal;
}

function withQuery(path: string, query?: Record<string, QueryValue>): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") params.append(key, String(value));
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

async function send(path: string, options: RequestOptions, token: string | null): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Emts-Client": "web",
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers["Authorization"] = `Bearer ${token}`;

  try {
    return await fetch(`${API_PREFIX}${withQuery(path, options.query)}`, {
      method: options.method ?? "GET",
      headers,
      credentials: "include",
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "network_error", "Cannot reach the E Marks the Spot server. Check your connection and try again.");
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  try {
    const data = (await res.json()) as {
      error?: { code?: string; message?: string; requestId?: string; details?: unknown };
    };
    const e = data.error;
    return new ApiError(res.status, e?.code ?? "error", e?.message ?? "Something went wrong.", e?.requestId, e?.details);
  } catch {
    return new ApiError(res.status, "error", "Something went wrong.");
  }
}

/**
 * Exchanges the httpOnly refresh cookie for a new access token. Calls made at the same moment share ONE request.
 * Resolves to null when there is no valid session.
 */
export function refreshSession(): Promise<SessionResponse | null> {
  refreshInFlight ??= (async () => {
    try {
      const res = await send("/auth/refresh", { method: "POST", body: {} }, null);
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const session = (await res.json()) as SessionResponse;
      setAccessToken(session.accessToken, session.expiresIn);
      return session;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/** Sends a JSON request to /api/v1<path> and returns the parsed JSON (or undefined for 204). Throws ApiError on failure. */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (options.auth && accessToken && accessTokenExpiresAt > 0 && Date.now() > accessTokenExpiresAt - 30_000) {
    await refreshSession();
  }

  let res = await send(path, options, options.auth ? accessToken : null);

  if (res.status === 401 && options.auth) {
    const refreshed = await refreshSession();
    if (refreshed) {
      res = await send(path, options, refreshed.accessToken);
    } else {
      sessionLostHandler?.();
    }
  }

  if (res.status === 204) return undefined as T;
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as T;
}

/* ------------------------------------------------------------------ */
/* Endpoint wrappers - auth                                             */
/* ------------------------------------------------------------------ */

export const authApi = {
  register: (input: RegisterInput) => apiRequest<SessionResponse>("/auth/register", { method: "POST", body: input }),
  login: (input: LoginInput) => apiRequest<SessionResponse>("/auth/login", { method: "POST", body: input }),
  logout: () => apiRequest<void>("/auth/logout", { method: "POST", body: {} }),
  logoutAll: () => apiRequest<void>("/auth/logout-all", { method: "POST", body: {}, auth: true }),
  me: () => apiRequest<{ user: ApiUser }>("/auth/me", { auth: true }),
  changePassword: (input: ChangePasswordInput) =>
    apiRequest<SessionResponse>("/auth/change-password", { method: "POST", body: input, auth: true }),

  verifyEmail: (token: string) => apiRequest<{ verified: boolean }>("/auth/verify-email", { method: "POST", body: { token } }),
  resendVerification: () => apiRequest<{ ok?: boolean } | undefined>("/auth/resend-verification", { method: "POST", body: {}, auth: true }),
  forgotPassword: (email: string) => apiRequest<{ ok: boolean; message: string }>("/auth/forgot-password", { method: "POST", body: { email } }),
  resetPassword: (token: string, newPassword: string) =>
    apiRequest<{ ok: boolean }>("/auth/reset-password", { method: "POST", body: { token, newPassword } }),

  twoFactorStatus: () => apiRequest<TwoFactorStatus>("/auth/2fa/status", { auth: true }),
  /** Pass the setupToken (from a "two_factor_setup_required" login error) when the user is not signed in yet. */
  twoFactorSetup: (setupToken?: string) =>
    apiRequest<TwoFactorSetup>("/auth/2fa/setup", { method: "POST", body: setupToken ? { setupToken } : {}, auth: !setupToken }),
  twoFactorEnable: (code: string, setupToken?: string) =>
    apiRequest<TwoFactorEnabled>("/auth/2fa/enable", { method: "POST", body: setupToken ? { code, setupToken } : { code }, auth: !setupToken }),
  twoFactorDisable: (password: string, otp: string) =>
    apiRequest<void>("/auth/2fa/disable", { method: "POST", body: { password, otp }, auth: true }),
  newRecoveryCodes: (password: string, otp: string) =>
    apiRequest<{ recoveryCodes: string[]; note: string }>("/auth/2fa/recovery-codes", { method: "POST", body: { password, otp }, auth: true }),
};

// File: web/src/lib/api.ts
// End of file