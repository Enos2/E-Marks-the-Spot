/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/Layout.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The page frame of the E Marks the Spot website: the sticky header (brand + navigation + account area), the main
 *   content area where each page appears, and the footer. It also exports a reusable <Spinner /> loading indicator.
 *
 * DETAILED EXPLANATION:
 *   - Layout is used as a "layout route" in App.tsx. React Router renders <Outlet /> where the current page belongs, so
 *     every page automatically gets the same header and footer without repeating them.
 *   - The navigation changes with the user's state, read from useAuth() (web/src/lib/auth.tsx):
 *       * loading          -> no account buttons yet (the first session check is still running)
 *       * anonymous        -> "Sign in" and "Create account" buttons
 *       * authenticated    -> a "My Marks" link, the user's display name, an "Admin" badge for admin roles, and "Sign out"
 *   - "Sign out" calls logout() from the auth context, which tells the server to revoke the refresh token and clears the
 *     in-memory access token.
 *   - NavLink adds the "active" class to the link of the page the visitor is on; global.css styles it.
 *   - <Spinner /> is exported from here so App.tsx can show it while the session is being restored.
 *
 * CONNECTS TO: web/src/lib/auth.tsx (user state), web/src/App.tsx (mounts this layout), web/src/styles/global.css (classes).
 *
 * AI NOTE: Add new top-level navigation links in the <nav> block below. Keep Layout free of data fetching: pages fetch data.
 */
import { Link, NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../lib/auth";

/** Centred loading indicator. `label` is read aloud by screen readers. */
export function Spinner({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="center-screen" role="status" aria-live="polite">
      <div className="spinner" aria-hidden="true" />
      <span className="muted">{label}</span>
    </div>
  );
}

const navClass = ({ isActive }: { isActive: boolean }): string | undefined => (isActive ? "active" : undefined);

export default function Layout() {
  const { status, user, logout } = useAuth();

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="container header-inner">
          <Link to="/" className="brand" aria-label="E Marks the Spot - home">
            <span className="brand-x" aria-hidden="true">
              ✕
            </span>
            <span>E Marks the Spot</span>
          </Link>

          <nav className="nav" aria-label="Main navigation">
            <NavLink to="/" end className={navClass}>
              Home
            </NavLink>
            {status === "authenticated" && (
              <NavLink to="/my-marks" className={navClass}>
                My Marks
              </NavLink>
            )}
            <span className="nav-spacer" />

            {status === "anonymous" && (
              <>
                <Link to="/login" className="btn btn-ghost">
                  Sign in
                </Link>
                <Link to="/register" className="btn btn-primary">
                  Create account
                </Link>
              </>
            )}

            {status === "authenticated" && user && (
              <div className="user-chip">
                <span>{user.displayName}</span>
                {user.isAdmin && <span className="badge">Admin</span>}
                <button type="button" className="btn btn-ghost" onClick={() => void logout()}>
                  Sign out
                </button>
              </div>
            )}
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
    </div>
  );
}

// File: web/src/components/Layout.tsx
// End of file