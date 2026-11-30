/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/Layout.tsx
 * STATUS: UPDATED FILE (FINAL FORM) - the menu now builds itself from the page registry; adds the notification bell, the announcement and
 *         "verify your email" banners, the user menu and the always-there "I am lost" button. It should not need editing again.
 *
 * PURPOSE:
 *   The page frame of the E Marks the Spot website: banners, the sticky top bar (brand, menu, notifications, account), the page content
 *   area (where each page appears) and the footer.
 *
 * DETAILED EXPLANATION:
 *   - MENU: built from the pages that declare a `nav` entry (see lib/page-registry.ts), filtered by who is looking: signed-out visitors see
 *     public and "guest" pages, signed-in members see "auth" pages, admins also see "admin" pages. New pages appear here by themselves.
 *   - SIGNED-OUT: "Sign in" and "Create account" buttons.
 *   - SIGNED-IN: a bell with the number of unread notifications (checked when the page opens and every minute), and a user menu with Profile,
 *     Notifications, Settings, the Admin panel (admins only) and Sign out.
 *   - BANNERS: (1) an announcement written by the team in the admin panel (info / warning / critical), loaded from the public meta endpoint;
 *     (2) for members whose email is not verified yet, a reminder with a "Resend email" button.
 *   - HELP BUTTON: signed-in members always have the floating "I am lost" button (components/HelpButton.tsx).
 *   - The links /u/<username>, /notifications, /settings and /admin lead to pages added in later stages; until then they show "Page not found".
 *
 * CONNECTS TO: lib/page-registry.ts, lib/auth.tsx, lib/endpoints.ts (metaApi, usersApi), components/HelpButton.tsx, components/ui.tsx.
 *
 * AI NOTE: Keep Layout free of page-specific data fetching. Add menu items by giving a page a `nav` entry, not by editing this file.
 */
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { authApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { metaApi, usersApi } from "../lib/endpoints";
import { useInterval } from "../lib/hooks";
import { menuEntries } from "../lib/page-registry";
import HelpButton from "./HelpButton";
import { Avatar } from "./ui";

const navClass = ({ isActive }: { isActive: boolean }): string | undefined => (isActive ? "active" : undefined);

export default function Layout() {
  const { status, user, logout } = useAuth();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [announcement, setAnnouncement] = useState<{ message: string; level: "info" | "warning" | "critical" } | null>(null);
  const [resendState, setResendState] = useState<"idle" | "sending" | "sent">("idle");

  const authenticated = status === "authenticated";
  const items = menuEntries({ authenticated, admin: Boolean(user?.isAdmin) });

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let cancelled = false;
    metaApi
      .announcement()
      .then((a) => {
        if (!cancelled && a.active && a.message) setAnnouncement({ message: a.message, level: a.level });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function loadUnread() {
    try {
      setUnread((await usersApi.unreadCount()).unread);
    } catch {
      // The bell is a convenience; ignore failures.
    }
  }

  useEffect(() => {
    if (authenticated) void loadUnread();
    else setUnread(0);
  }, [authenticated]);

  useInterval(() => void loadUnread(), authenticated ? 60_000 : null);

  async function resendVerification() {
    setResendState("sending");
    try {
      await authApi.resendVerification();
      setResendState("sent");
    } catch {
      setResendState("idle");
    }
  }

  return (
    <div className="app-shell">
      {announcement ? (
        <div className={`banner banner-${announcement.level}`} role="status">
          {announcement.message}
        </div>
      ) : null}

      {authenticated && user && !user.emailVerified ? (
        <div className="banner banner-warning" role="status">
          Please verify your email address. We sent you a link.
          {resendState === "sent" ? (
            <span> Sent! Check your inbox.</span>
          ) : (
            <button type="button" className="btn btn-secondary" onClick={() => void resendVerification()} disabled={resendState === "sending"}>
              {resendState === "sending" ? "Sending..." : "Resend email"}
            </button>
          )}
        </div>
      ) : null}

      <header className="site-header">
        <div className="container header-inner">
          <Link to="/" className="brand" aria-label="E Marks the Spot - home">
            <span className="brand-x" aria-hidden="true">
              ✕
            </span>
            <span>E Marks the Spot</span>
          </Link>

          <nav className="nav" aria-label="Main navigation">
            {items.map(({ route }) => (
              <NavLink key={route.path} to={route.path} end={route.path === "/"} className={navClass}>
                {route.nav?.label ?? route.title}
              </NavLink>
            ))}
            <span className="nav-spacer" />

            {status === "anonymous" ? (
              <>
                <Link to="/login" className="btn btn-ghost">
                  Sign in
                </Link>
                <Link to="/register" className="btn btn-primary">
                  Create account
                </Link>
              </>
            ) : null}

            {authenticated && user ? (
              <>
                <Link to="/notifications" className="bell" aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ""}`}>
                  🔔
                  {unread > 0 ? <span className="bell-badge">{unread > 99 ? "99+" : unread}</span> : null}
                </Link>
                <div className="user-menu">
                  <button type="button" className="user-menu-button" onClick={() => setMenuOpen((v) => !v)} aria-expanded={menuOpen} aria-haspopup="menu">
                    <Avatar person={{ displayName: user.displayName }} size={30} />
                    <span>{user.displayName}</span>
                    {user.isAdmin ? <span className="badge">Admin</span> : null}
                  </button>
                  {menuOpen ? (
                    <div className="user-menu-panel" role="menu">
                      <Link to={`/u/${user.username}`} role="menuitem">
                        My profile
                      </Link>
                      <Link to="/notifications" role="menuitem">
                        Notifications
                      </Link>
                      <Link to="/settings" role="menuitem">
                        Settings
                      </Link>
                      {user.isAdmin ? (
                        <Link to="/admin" role="menuitem">
                          Admin panel
                        </Link>
                      ) : null}
                      <button type="button" role="menuitem" onClick={() => void logout()}>
                        Sign out
                      </button>
                    </div>
                  ) : null}
                </div>
              </>
            ) : null}
          </nav>
        </div>
      </header>

      <main className="page">
        <div className="container">
          <Outlet />
        </div>
      </main>

      <footer className="site-footer">
        <div className="container">© {new Date().getFullYear()} E Marks the Spot. Mark the places you have been.</div>
      </footer>

      {authenticated ? <HelpButton /> : null}
    </div>
  );
}

// File: web/src/components/Layout.tsx
// End of file