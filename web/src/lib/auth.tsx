/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/auth.tsx
 * STATUS: UPDATED FILE - login accepts a 2FA code, adds acceptSession() (for password change) and refreshUser() (after verifying email / enabling 2FA).
 *
 * PURPOSE:
 *   React context that holds the signed-in user for the E Marks the Spot website: restores the session on page load (silent refresh),
 *   and exposes login, register, logout and session helpers to every page through the useAuth() hook.
 *
 * DETAILED EXPLANATION:
 *   STATES: "loading" (first session check still running: show a spinner, do NOT redirect yet), "authenticated", "anonymous".
 *   login(identifier, password, otp?): if the server answers with code "two_factor_required" the login page must ask for the 6-digit code and
 *   call login again WITH the otp; if it answers "two_factor_setup_required" the page reads err.setupToken() and sends the admin to the 2FA setup page.
 *   acceptSession(session): use it after an API call that returns a NEW session (change password): it stores the new access token and user.
 *   refreshUser(): reloads the user from the server (emailVerified, twoFactorEnabled ...) after those things change.
 *
 * AI NOTE: Pages must never call authApi directly for login/register/logout; go through useAuth() so the user state stays in sync.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  authApi,
  refreshSession,
  setAccessToken,
  setSessionLostHandler,
  type ApiUser,
  type RegisterInput,
  type SessionResponse,
} from "./api";

export type AuthStatus = "loading" | "authenticated" | "anonymous";

interface AuthContextValue {
  status: AuthStatus;
  user: ApiUser | null;
  login: (identifier: string, password: string, otp?: string) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => Promise<void>;
  acceptSession: (session: SessionResponse) => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<ApiUser | null>(null);

  const applySession = useCallback((session: SessionResponse) => {
    setAccessToken(session.accessToken, session.expiresIn);
    setUser(session.user);
    setStatus("authenticated");
  }, []);

  const clearSession = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setStatus("anonymous");
  }, []);

  // On first load, try to restore the session from the httpOnly refresh cookie.
  useEffect(() => {
    let cancelled = false;
    setSessionLostHandler(clearSession);

    void (async () => {
      const session = await refreshSession();
      if (cancelled) return;
      if (session) applySession(session);
      else clearSession();
    })();

    return () => {
      cancelled = true;
      setSessionLostHandler(null);
    };
  }, [applySession, clearSession]);

  const login = useCallback(
    async (identifier: string, password: string, otp?: string) => {
      applySession(await authApi.login({ identifier, password, ...(otp ? { otp } : {}) }));
    },
    [applySession],
  );

  const register = useCallback(
    async (input: RegisterInput) => {
      applySession(await authApi.register(input));
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Even if the server cannot be reached, the local session must end.
    }
    clearSession();
  }, [clearSession]);

  const refreshUser = useCallback(async () => {
    try {
      const result = await authApi.me();
      setUser(result.user);
    } catch {
      // Keep the current user; a failed refresh must not sign anyone out.
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, login, register, logout, acceptSession: applySession, refreshUser }),
    [status, user, login, register, logout, applySession, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

// File: web/src/lib/auth.tsx
// End of file