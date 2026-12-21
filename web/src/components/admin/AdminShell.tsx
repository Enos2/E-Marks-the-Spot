/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/AdminShell.tsx
 * STATUS: UPDATED FILE - adds the "Community" section (support messages and invite codes; needs the reports.read permission).
 *
 * PURPOSE:
 *   The frame around every admin page: the title, the admin's own role, the bar of sections the admin may open, and a clear message when a role does not have access to a section.
 *
 * DETAILED EXPLANATION:
 *   - Sections: Dashboard, Users, Reports, Moderation, Businesses, Community, Safety alerts, Payments, Operations, Audit log and Settings. A section appears in the bar only if the admin's role holds the
 *     permission that section needs (Settings is open to every admin; the panels inside it check their own permission).
 *   - If an admin opens a section address they have no permission for, the page says so instead of showing empty data.
 *   - The role badge shows the admin's role and rank. Rank decides whom they can manage: only people of LOWER rank.
 *   - Everything the admin does here is recorded in the audit log by the server.
 *
 * CONNECTS TO: components/admin/AdminContext.tsx, components/ui.tsx, pages/admin.page.tsx.
 */
import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { Notice, PageHeader, Spinner } from "../ui";
import { AdminProvider, useAdmin } from "./AdminContext";
import "../../styles/admin.css";

const SECTIONS: Array<{ path: string; label: string; permission: string | null; end?: boolean }> = [
  { path: "/admin", label: "Dashboard", permission: "stats.read", end: true },
  { path: "/admin/users", label: "Users", permission: "users.read" },
  { path: "/admin/reports", label: "Reports", permission: "reports.read" },
  { path: "/admin/moderation", label: "Moderation", permission: "content.moderate" },
  { path: "/admin/businesses", label: "Businesses", permission: "content.moderate" },
  { path: "/admin/community", label: "Community", permission: "reports.read" },
  { path: "/admin/safety", label: "Safety alerts", permission: "help.view" },
  { path: "/admin/payments", label: "Payments", permission: "system.manage" },
  { path: "/admin/operations", label: "Operations", permission: "system.manage" },
  { path: "/admin/audit", label: "Audit log", permission: "audit.read" },
  { path: "/admin/settings", label: "Settings", permission: null },
];

function Inner({ permission, children }: { permission: string | null; children: ReactNode }) {
  const admin = useAdmin();

  if (admin.loading) return <Spinner label="Checking your admin permissions..." />;
  if (admin.error) return <Notice kind="error">{admin.error}</Notice>;

  const allowed = permission === null || admin.can(permission);
  return (
    <>
      <PageHeader
        title="Admin panel"
        subtitle="Run E Marks the Spot safely. Every action is recorded."
        actions={admin.mine ? <span className="badge">{admin.mine.name.replace("_", " ")} · rank {admin.mine.rank}</span> : null}
      />
      <nav className="admin-nav" aria-label="Admin sections">
        {SECTIONS.filter((s) => s.permission === null || admin.can(s.permission)).map((s) => (
          <NavLink key={s.path} to={s.path} end={s.end} className={({ isActive }) => (isActive ? "active" : undefined)}>
            {s.label}
          </NavLink>
        ))}
      </nav>
      {allowed ? children : <Notice kind="warn">Your role ({admin.mine?.name ?? "unknown"}) does not have access to this section.</Notice>}
    </>
  );
}

export default function AdminShell({ permission, children }: { permission: string | null; children: ReactNode }) {
  return (
    <AdminProvider>
      <Inner permission={permission}>{children}</Inner>
    </AdminProvider>
  );
}

// File: web/src/components/admin/AdminShell.tsx
// End of file