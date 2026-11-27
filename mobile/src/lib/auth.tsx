/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/src/lib/auth.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   React context that holds the signed-in user for the E Marks the Spot mobile app. It restores the session when the app
 *   opens and gives every screen login, register and logout through the useAuth() hook.
 *
 * DETAILED EXPLANATION:
 *   STATES (status):
 *     "loading"        the app has just opened and is checking secure storage for a saved session
 *     "authenticated"  a valid session exists; `user` is filled in
 *     "anonymous"      nobody is signed in
 *   While the status is "loading" the root layout (app/_layout.tsx) shows a spinner instead of redirecting, so the user never
 *   sees a flash of the sign-in screen when they are already signed in.
 *
 *   ON APP START: refreshSession() (api.ts) reads the refresh token from secure storage and asks the server for a fresh
 *   access token. Success -> authenticated. No token or an invalid token -> anonymous.
 *
 *   LOGIN / REGISTER: call the API, then adoptSession() stores the tokens (access in memory, refresh in secure storage).
 *
 *   LOGOUT: asks the server to revoke the session (errors are ignored so the user can always sign out, even offline) and then
 *   wipes the local tokens with endLocalSession().
 *
 *   SESSION LOST: if a protected API call discovers the session is dead, api.ts calls the handler registered here and the
 *   user is returned to the sign-in screen automatically.
 *
 * USED BY: app/_layout.tsx (provider and redirects), the sign-in/register screens, the Profile tab.
 *
 * AI NOTE: Screens must use useAuth() for login/register/logout rather than calling authApi directly, so user state stays
 *          in sync. Do not keep tokens in React state; api.ts and storage.ts own them.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  adoptSession,
  authApi,
  endLocalSession,
  refreshSession,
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

  const applySession = useCallback(async (session: SessionResponse) => {
    await adoptSession(session);
    setUser(session.user);
    setStatus("authenticated");
  }, []);

  const clearSession = useCallback(async () => {
    await endLocalSession();
    setUser(null);
    setStatus("anonymous");
  }, []);

  // When the app opens, try to restore the session from secure storage.
  useEffect(() => {
    let cancelled = false;
    setSessionLostHandler(() => {
      void clearSession();
    });

    void (async () => {
      const session = await refreshSession();
      if (cancelled) return;
      if (session) {
        setUser(session.user);
        setStatus("authenticated");
      } else {
        setUser(null);
        setStatus("anonymous");
      }
    })();

    return () => {
      cancelled = true;
      setSessionLostHandler(null);
    };
  }, [clearSession]);

  const login = useCallback(
    async (identifier: string, password: string) => {
      await applySession(await authApi.login({ identifier, password }));
    },
    [applySession],
  );

  const register = useCallback(
    async (input: RegisterInput) => {
      await applySession(await authApi.register(input));
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Even if the server cannot be reached, the local session must end.
    }
    await clearSession();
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

// File: mobile/src/lib/auth.tsx
// End of file