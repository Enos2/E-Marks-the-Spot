/**
 * File: web/src/lib/auth.tsx
 * Purpose: React context that holds the signed-in user for the E Marks the Spot website: restores the session on page load
 *          (silent refresh), and exposes login, register and logout to every page via the useAuth() hook.
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: Pages must never call authApi directly for login/register/logout - go through useAuth() so the user state stays in sync.
 *          "loading" means the first session check is still running: show a spinner, do NOT redirect yet.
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
  login: (identifier: string, password: string) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<ApiUser | null>(null);

  const applySession = useCallback((session: SessionResponse) => {
    setAccessToken(session.accessToken);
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
    async (identifier: string, password: string) => {
      applySession(await authApi.login({ identifier, password }));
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

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, login, register, logout }),
    [status, user, login, register, logout],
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