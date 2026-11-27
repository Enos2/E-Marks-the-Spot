/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/src/lib/api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The ONLY place the mobile app talks to the E Marks the Spot API server. It builds requests, turns failures into
 *   friendly typed errors, keeps the short-lived access token in memory, and silently renews it using the refresh token
 *   kept in secure storage.
 *
 * DETAILED EXPLANATION:
 *   BASE URL: taken from EXPO_PUBLIC_API_URL (see mobile/.env.example). Without it the app uses localhost on iOS and
 *   10.0.2.2 on the Android emulator. All endpoints live under /api/v1.
 *
 *   HOW THE MOBILE APP DIFFERS FROM THE WEBSITE: phones have no browser cookie jar, so the server (told by the header
 *   "X-Emts-Client: mobile") returns the refresh token in the JSON body, and this file sends it back in the JSON body of
 *   /auth/refresh and /auth/logout. The token is stored with storage.ts (encrypted), never anywhere else.
 *
 *   TOKENS:
 *     - access token  : kept in a variable in memory only; sent as "Authorization: Bearer ...". Lost when the app closes.
 *     - refresh token : in secure storage; ROTATES on every refresh. The new one is saved immediately.
 *
 *   SILENT REFRESH: when a protected request gets 401, apiRequest() refreshes once and retries. Several requests that
 *   fail at the same moment share ONE refresh call (refreshInFlight), because the server treats a reused old refresh token
 *   as theft and ends the whole session.
 *   If the refresh fails with 401/403 the stored token is deleted and the app is told the session is lost (it returns to the
 *   sign-in screen). If it fails because of a network problem or a server error, the stored token is KEPT so the user is not
 *   signed out just because they entered a tunnel.
 *
 *   TIMEOUT: React Native's fetch has no timeout, so each request is aborted after 15 seconds with a clear message.
 *
 * USED BY: mobile/src/lib/auth.tsx and, later, every screen that needs server data (through endpoint wrappers at the bottom).
 *
 * AI NOTE: Never call fetch() directly from screens; add a wrapper here. Never log tokens or passwords. Every request must
 *          carry "X-Emts-Client: mobile". New endpoint wrappers go in the section at the bottom of this file.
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
/* Session state (access token in memory) and session-lost callback     */
/* ------------------------------------------------------------------ */

let accessToken: string | null = null;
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
  if (session.refreshToken) await saveRefreshToken(session.refreshToken);
}

/** Forgets the session on this phone (does not contact the server). */
export async function endLocalSession(): Promise<void> {
  accessToken = null;
  await clearRefreshToken();
}

/* ------------------------------------------------------------------ */
/* Low-level request plumbing                                           */
/* ------------------------------------------------------------------ */

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** When true, sends the access token and silently refreshes it once if the server answers 401. */
  auth?: boolean;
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
    return await fetch(`${API_PREFIX}${path}`, {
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
    const details = Array.isArray(e?.details) ? (e?.details as FieldIssue[]) : undefined;
    return new ApiError(res.status, e?.code ?? "error", e?.message ?? "Something went wrong.", e?.requestId, details);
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
};

/* Planned wrappers (added with their server modules): marksApi, mediaApi, socialApi, huntsApi, helpApi, aiApi */

// File: mobile/src/lib/api.ts
// End of file