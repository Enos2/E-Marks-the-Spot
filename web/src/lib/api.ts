/**
 * File: web/src/lib/api.ts
 * Purpose: The ONLY place the website talks to the E Marks the Spot API. Handles the base URL, JSON requests, typed errors,
 *          the in-memory access token, and automatic silent refresh (the refresh token lives in an httpOnly cookie).
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: NEVER store the access token or refresh token in localStorage/sessionStorage (XSS would steal them).
 *          The access token lives in this module's memory only; the refresh token is an httpOnly cookie the browser sends itself.
 *          Every request must send "X-Emts-Client: web" and credentials: "include" (the server's CSRF defence relies on this).
 *          Add new endpoint wrappers at the bottom of this file, not inside components.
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
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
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
  readonly details: FieldIssue[] | undefined;

  constructor(status: number, code: string, message: string, requestId?: string, details?: FieldIssue[]) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

/** Turns any thrown value into a short, human-friendly message for the UI. */
export function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "validation_error" && err.details && err.details.length > 0) {
      return err.details.map((d) => d.message).join(" ");
    }
    return err.message;
  }
  return "Something unexpected happened. Please try again.";
}

/* ------------------------------------------------------------------ */
/* Access token (memory only) and session-lost notification             */
/* ------------------------------------------------------------------ */

let accessToken: string | null = null;
let sessionLostHandler: (() => void) | null = null;
let refreshInFlight: Promise<SessionResponse | null> | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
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

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** When true, sends the access token and silently refreshes it once if the server answers 401. */
  auth?: boolean;
  signal?: AbortSignal;
}

async function send(path: string, options: RequestOptions, token: string | null): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Emts-Client": "web",
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers["Authorization"] = `Bearer ${token}`;

  try {
    return await fetch(`${API_PREFIX}${path}`, {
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
    const details = Array.isArray(e?.details) ? (e?.details as FieldIssue[]) : undefined;
    return new ApiError(res.status, e?.code ?? "error", e?.message ?? "Something went wrong.", e?.requestId, details);
  } catch {
    return new ApiError(res.status, "error", "Something went wrong.");
  }
}

/**
 * Exchanges the httpOnly refresh cookie for a new access token. Calls made at the same moment share ONE request,
 * because the server rotates the refresh token on every use and a second parallel call would look like token theft.
 * Resolves to null when there is no valid session.
 */
export function refreshSession(): Promise<SessionResponse | null> {
  refreshInFlight ??= (async () => {
    try {
      const res = await send("/auth/refresh", { method: "POST", body: {} }, null);
      if (!res.ok) {
        accessToken = null;
        return null;
      }
      const session = (await res.json()) as SessionResponse;
      accessToken = session.accessToken;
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
};

/* Planned wrappers (added with their server modules): marksApi, mediaApi, socialApi, huntsApi, helpApi, adminApi, aiApi */

// File: web/src/lib/api.ts
// End of file