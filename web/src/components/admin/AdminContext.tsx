/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/AdminContext.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Tells every part of the admin panel what the signed-in admin is allowed to do.
 *
 * DETAILED EXPLANATION:
 *   - The server keeps a list of roles (support, moderator, admin, super admin) with a RANK and a set of PERMISSIONS (for example users.suspend or reports.handle). The panel loads that
 *     list once (it is kept in memory for the visit, per person) and finds the signed-in admin's own role in it.
 *   - useAdmin() returns { can(permission), mine, roles, loading, error }. Sections and buttons use can("...") to HIDE what the admin cannot use, so nobody sees a button that would
 *     only answer "not allowed". This is a convenience: the SERVER checks the permission, the rank rule (you can only act on people of lower rank) and writes the audit log for every action.
 *   - `roles` also tells which roles THIS admin may assign (assignableByYou: strictly lower than their own rank).
 *
 * CONNECTS TO: lib/endpoints.ts (adminApi.roles), lib/auth.tsx, components/admin/AdminShell.tsx and every admin section.
 *
 * AI NOTE: Never rely on this for security; it only shapes the screen.
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { describeError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { adminApi, type AdminRole } from "../../lib/endpoints";

interface AdminContextValue {
  roles: AdminRole[];
  mine: AdminRole | null;
  loading: boolean;
  error: string | null;
  can: (permission: string) => boolean;
}

const AdminContext = createContext<AdminContextValue | null>(null);
let cache: { userId: string; roles: AdminRole[] } | null = null;

export function AdminProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? "";
  const [roles, setRoles] = useState<AdminRole[] | null>(cache && cache.userId === userId ? cache.roles : null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cache && cache.userId === userId) return;
    let cancelled = false;
    adminApi
      .roles()
      .then((result) => {
        cache = { userId, roles: result.items };
        if (!cancelled) setRoles(result.items);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describeError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const mine = roles?.find((r) => r.name === user?.role) ?? null;
  const value = useMemo<AdminContextValue>(
    () => ({
      roles: roles ?? [],
      mine,
      loading: roles === null && error === null,
      error,
      can: (permission: string) => mine?.permissions.includes(permission) ?? false,
    }),
    [roles, mine, error],
  );

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}

export function useAdmin(): AdminContextValue {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdmin must be used inside <AdminProvider>");
  return ctx;
}

// File: web/src/components/admin/AdminContext.tsx
// End of file