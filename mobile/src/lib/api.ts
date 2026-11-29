/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/src/lib/api.ts
 * STATUS: UPDATED FILE - adds query-string support, proactive token refresh (before expiry), richer errors (details/setup token),
 *         and the new auth endpoints (2FA, email verification, forgot/reset password).
 *
 * PURPOSE:
 *   The ONLY place the mobile app talks to the E Marks the Spot API server. It builds requests, turns failures into friendly typed errors,
 *   keeps the short-lived access token in memory, and silently renews it using the refresh token kept in secure storage.
 *   Endpoint wrappers for every other module live in mobile/src/lib/endpoints.ts and all use apiRequest() from this file.
 *
 * DETAILED EXPLANATION:
 *   BASE URL: taken from EXPO_PUBLIC_API_URL (see mobile/.env.example). Without it the app uses localhost on iOS and 10.0.2.2 on the Android
 *   emulator. All endpoints live under /api/v1.
 *   MOBILE vs WEB: phones have no browser cookie jar, so the server (told by the header "X-Emts-Client: mobile") returns the refresh token in the
 *   JSON body, and this file sends it back in the body of /auth/refresh and /auth/logout. It is stored only with storage.ts (encrypted).
 *   TOKENS: access token = memory only (15 min); refresh token = secure storage, ROTATES on every refresh and the new one is saved at once.
 *   PROACTIVE REFRESH: before an authenticated request, if the access token expires within 30 seconds it is refreshed first (important because
 *   "optional auth" endpoints treat an expired token as "not signed in" instead of answering 401). A 401 still triggers one refresh + retry.
 *   SINGLE-FLIGHT REFRESH: simultaneous refreshes share ONE request (the server treats a reused old refresh token as theft).
 *   If the refresh fails with 401/403 the stored token is deleted and the app is told the session is lost; if it fails for a network problem
 *   or a server error the stored token is KEPT, so the user is not signed out just because they entered a tunnel.
 *   TIMEOUT: React Native's fetch has no timeout, so each request is aborted after 15 seconds with a clear message.
 *   ERRORS: ApiError {status, code, message, requestId, details}; helpers fieldIssues() and setupToken() (for admins who must set up 2FA).
 *
 * AI NOTE: Never call fetch() directly from screens; add a wrapper in endpoints.ts. Never log tokens or passwords.
 *          Every request must carry "X-Emts-Client: mobile".
 */
import { Platform } from "react-native";
import { clearRefreshToken, loadRefreshToken, saveRefreshToken } from "./storage";

const DEFAULT_API_URL = Platform.OS === "android" ? "http://10.0.2.2:4000" : "http://localhost:4000";
export const API_BASE: string = (process.env.EXPO_PUBLIC_API_URL || DEFAULT_API_URL).replace(/\/+$/, "");
const API_PREFIX = `${API_BASE}/api/v1`;
const REQUEST_TIMEOUT_MS = 15_000;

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
  /** Present for mobile clients only (the server sends it in the body instead of a cookie). */
  refreshToken?: string;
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
/* Session state (access token in memory) and session-lost callback     */
/* ------------------------------------------------------------------ */

let accessToken: string | null = null;
let accessTokenExpiresAt = 0;
let sessionLostHandler: (() => void) | null = null;
let refreshInFlight: Promise<SessionResponse | null> | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

/** The auth provider registers a callback so the UI can return to the sign-in screen when the session dies. */
export function setSessionLostHandler(handler: (() => void) | null): void {
  sessionLostHandler = handler;
}

/** Call after a successful login/register/refresh: keeps the access token in memory and the refresh token in secure storage. */
export async function adoptSession(session: SessionResponse): Promise<void> {
  accessToken = session.accessToken;
  accessTokenExpiresAt = Date.now() + session.expiresIn * 1000;
  if (session.refreshToken) await saveRefreshToken(session.refreshToken);
}

/** Forgets the session on this phone (does not contact the server). */
export async function endLocalSession(): Promise<void> {
  accessToken = null;
  accessTokenExpiresAt = 0;
  await clearRefreshToken();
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
}

function withQuery(path: string, query?: Record<string, QueryValue>): string {
  if (!query) return path;
  const params: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      params.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
  }
  return params.length > 0 ? `${path}?${params.join("&")}` : path;
}

function isAbortError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { name?: string }).name === "AbortError";
}

async function send(path: string, options: RequestOptions, token: string | null): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Emts-Client": "mobile",
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(`${API_PREFIX}${withQuery(path, options.query)}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    if (isAbortError(err)) {
      throw new ApiError(0, "timeout", "The server took too long to answer. Please try again.");
    }
    throw new ApiError(0, "network_error", "Cannot reach the E Marks the Spot server. Check your internet connection and try again.");
  } finally {
    clearTimeout(timer);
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
 * Exchanges the stored refresh token for a new access token (and a NEW refresh token, which is saved at once).
 * Simultaneous calls share one request. Resolves to null when there is no usable session.
 */
export function refreshSession(): Promise<SessionResponse | null> {
  refreshInFlight ??= (async () => {
    try {
      const stored = await loadRefreshToken();
      if (!stored) return null;

      const res = await send("/auth/refresh", { method: "POST", body: { refreshToken: stored } }, null);
      if (!res.ok) {
        accessToken = null;
        accessTokenExpiresAt = 0;
        // Forget the token only when the server says it is no longer valid; keep it for temporary problems (429, 5xx).
        if (res.status === 401 || res.status === 403) await clearRefreshToken();
        return null;
      }

      const session = (await res.json()) as SessionResponse;
      await adoptSession(session);
      return session;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/** Sends a JSON request to /api/v1<path> and returns the parsed JSON (undefined for 204). Throws ApiError on failure. */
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
  /** Tells the server to end this session. The caller must still run endLocalSession() afterwards. */
  logout: async (): Promise<void> => {
    const refreshToken = await loadRefreshToken();
    if (refreshToken) await apiRequest<void>("/auth/logout", { method: "POST", body: { refreshToken } });
  },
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

// File: mobile/src/lib/api.ts
// End of file