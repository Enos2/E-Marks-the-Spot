/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/admin.page.tsx
 * STATUS: UPDATED FILE - the Community page now starts with the "Beta health" numbers.
 *
 * PURPOSE:
 *   The pages of the admin panel (all under /admin). Only signed-in members with an admin role can open them.
 *
 * DETAILED EXPLANATION:
 *   This file exports a LIST of pages (see lib/page-registry.ts), one per admin section:
 *     /admin             Dashboard         (stats.read)         key numbers and charts
 *     /admin/users       Users             (users.read)         find and manage members
 *     /admin/reports     Reports           (reports.read)       the queue of member reports
 *     /admin/moderation  Moderation        (content.moderate)   hide or remove marks, hunts and collections
 *     /admin/businesses  Businesses        (content.moderate)   review Places listings, listing periods, sponsor labels, and the business pictures waiting for approval
 *     /admin/community   Community         (reports.read)       Beta health numbers, the support inbox and the invite codes of the closed beta
 *     /admin/safety      Safety alerts     (help.view)          review "I am lost" alerts
 *     /admin/payments    Payments          (system.manage)      Plus payments, reconcile, gift Plus
 *     /admin/operations  Operations        (system.manage)      email queue health and server errors
 *     /admin/audit       Audit log         (audit.read)         who did what, when and why
 *     /admin/settings    Settings          (open to admins)     AI switch, announcement, cleanup, background jobs, roles
 *   Each page is wrapped in the admin frame (AdminShell), which loads the admin's permissions, shows only the sections their role allows, and explains clearly when a section is not allowed.
 *   Only the Dashboard appears in the sidebar (as "Admin"); the other sections are reached through the section bar inside the panel.
 *   SECURITY: the website's "admin" access rule is only a convenience. Every admin call is checked again on the server for sign-in, admin role, the specific permission and the rank rule,
 *   and every action is written to the audit log.
 *
 * CONNECTS TO: components/admin/* and lib/page-registry.ts.
 */
import AdminSettings from "../components/admin/AdminSettings";
import AdminShell from "../components/admin/AdminShell";
import Audit from "../components/admin/Audit";
import BetaHealth from "../components/admin/BetaHealth";
import BusinessImagesPanel from "../components/admin/BusinessImagesPanel";
import BusinessPanel from "../components/admin/BusinessPanel";
import CommunityPanel from "../components/admin/CommunityPanel";
import Dashboard from "../components/admin/Dashboard";
import Moderation from "../components/admin/Moderation";
import OpsPanel from "../components/admin/OpsPanel";
import PaymentsPanel from "../components/admin/PaymentsPanel";
import Reports from "../components/admin/Reports";
import Safety from "../components/admin/Safety";
import Users from "../components/admin/Users";
import type { PageEntry } from "../lib/page-registry";

function DashboardPage() {
  return (
    <AdminShell permission="stats.read">
      <Dashboard />
    </AdminShell>
  );
}

function UsersPage() {
  return (
    <AdminShell permission="users.read">
      <Users />
    </AdminShell>
  );
}

function ReportsPage() {
  return (
    <AdminShell permission="reports.read">
      <Reports />
    </AdminShell>
  );
}

function ModerationPage() {
  return (
    <AdminShell permission="content.moderate">
      <Moderation />
    </AdminShell>
  );
}

function BusinessesPage() {
  return (
    <AdminShell permission="content.moderate">
      <BusinessPanel />
      <BusinessImagesPanel />
    </AdminShell>
  );
}

function CommunityPage() {
  return (
    <AdminShell permission="reports.read">
      <BetaHealth />
      <CommunityPanel />
    </AdminShell>
  );
}

function SafetyPage() {
  return (
    <AdminShell permission="help.view">
      <Safety />
    </AdminShell>
  );
}

function PaymentsPage() {
  return (
    <AdminShell permission="system.manage">
      <PaymentsPanel />
    </AdminShell>
  );
}

function OperationsPage() {
  return (
    <AdminShell permission="system.manage">
      <OpsPanel />
    </AdminShell>
  );
}

function AuditPage() {
  return (
    <AdminShell permission="audit.read">
      <Audit />
    </AdminShell>
  );
}

function SettingsPage() {
  return (
    <AdminShell permission={null}>
      <AdminSettings />
    </AdminShell>
  );
}

export const pages: PageEntry[] = [
  { route: { path: "/admin", access: "admin", title: "Admin", nav: { label: "Admin", order: 90 } }, Component: DashboardPage },
  { route: { path: "/admin/users", access: "admin", title: "Admin: Users" }, Component: UsersPage },
  { route: { path: "/admin/reports", access: "admin", title: "Admin: Reports" }, Component: ReportsPage },
  { route: { path: "/admin/moderation", access: "admin", title: "Admin: Moderation" }, Component: ModerationPage },
  { route: { path: "/admin/businesses", access: "admin", title: "Admin: Businesses" }, Component: BusinessesPage },
  { route: { path: "/admin/community", access: "admin", title: "Admin: Community" }, Component: CommunityPage },
  { route: { path: "/admin/safety", access: "admin", title: "Admin: Safety alerts" }, Component: SafetyPage },
  { route: { path: "/admin/payments", access: "admin", title: "Admin: Payments" }, Component: PaymentsPage },
  { route: { path: "/admin/operations", access: "admin", title: "Admin: Operations" }, Component: OperationsPage },
  { route: { path: "/admin/audit", access: "admin", title: "Admin: Audit log" }, Component: AuditPage },
  { route: { path: "/admin/settings", access: "admin", title: "Admin: Settings" }, Component: SettingsPage },
];

// File: web/src/pages/admin.page.tsx
// End of file