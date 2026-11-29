/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/src/lib/auth.tsx
 * STATUS: UPDATED FILE - login accepts a 2FA code, adds acceptSession() and refreshUser(), and registers/removes the phone's push token on sign-in/sign-out.
 *
 * PURPOSE:
 *   React context that holds the signed-in user for the E Marks the Spot mobile app. It restores the session when the app opens and gives
 *   every screen login, register, logout and session helpers through the useAuth() hook.
 *
 * DETAILED EXPLANATION:
 *   STATES: "loading" (checking secure storage for a saved session), "authenticated", "anonymous". While loading, the root layout shows a spinner
 *   instead of redirecting, so the user never sees a flash of the sign-in screen.
 *   ON APP START: refreshSession() (api.ts) reads the refresh token from secure storage and asks the server for a fresh access token.
 *   LOGIN: login(identifier, password, otp?). If the server answers "two_factor_required" the screen asks for the 6-digit code and calls login again
 *   with it; "two_factor_setup_required" (admins) gives err.setupToken() for the 2FA setup screen.
 *   PUSH NOTIFICATIONS: after a session starts, registerForPush() (push.ts) asks for permission and tells the server this phone's token, so
 *   alerts (help requests, hunt invitations, likes, comments) arrive as notifications. On logout the token is removed FIRST, so a signed-out phone
 *   stops receiving that person's notifications. Push is best effort: failures never block sign-in.
 *   LOGOUT: removes the push token, asks the server to revoke the session (errors ignored so the user can always sign out, even offline) and
 *   wipes the local tokens. SESSION LOST: if a protected API call discovers the session is dead, the user is returned to the sign-in screen.
 *   acceptSession(session): use after an API call that returns a NEW session (change password). refreshUser(): reload the user (email verified, 2FA).
 *
 * AI NOTE: Screens must use useAuth() for login/register/logout rather than calling authApi directly. Do not keep tokens in React state.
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
import { registerForPush, unregisterPush } from "./push";

export type AuthStatus = "loading" | "authenticated" | "anonymous";

interface AuthContextValue {
  status: AuthStatus;
  user: ApiUser | null;
  login: (identifier: string, password: string, otp?: string) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => Promise<void>;
  acceptSession: (session: SessionResponse) => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<ApiUser | null>(null);

  const applySession = useCallback(async (session: SessionResponse) => {
    await adoptSession(session);
    setUser(session.user);
    setStatus("authenticated");
    void registerForPush();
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
        void registerForPush();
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
    async (identifier: string, password: string, otp?: string) => {
      await applySession(await authApi.login({ identifier, password, ...(otp ? { otp } : {}) }));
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
      await unregisterPush(); // while the access token is still valid
    } catch {
      // Best effort.
    }
    try {
      await authApi.logout();
    } catch {
      // Even if the server cannot be reached, the local session must end.
    }
    await clearSession();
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

// File: mobile/src/lib/auth.tsx
// End of file