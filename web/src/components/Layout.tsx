/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/Layout.tsx
 * STATUS: UPDATED FILE - mounts the "We updated our Terms" window (ConsentBanner) for signed-in members, adds "Support" to the footers, and adds "Support" and "My data" to the user menu.
 *
 * PURPOSE:
 *   The page frame of the E Marks the Spot website. It chooses the right frame for who is looking, and puts every page inside it.
 *
 * DETAILED EXPLANATION:
 *   FOUR FRAMES
 *     1. Starting up (session check): the logo and a spinner, so nothing flashes.
 *     2. SIGNED IN - the app shell: a SIDEBAR on the left (logo, a big "Mark a spot" button, the menu, and at the bottom the person's card with a pop-up menu:
 *        My profile, Appearance, Notifications, Settings, Support, My data, Privacy terms and safety, Admin panel for admins, Sign out), a TOP BAR (search, theme toggle, notification bell with the
 *        unread number), the page content, and the always-there "I am lost" button. On a PHONE the sidebar is replaced by a bottom bar: Home, Map, a round Mark button,
 *        Activity (notifications) and Profile. If the member has not accepted the CURRENT Terms, a window asks them to (components/ConsentBanner.tsx).
 *     3. SIGNED OUT - public pages: a simple top bar (logo, theme toggle, Sign in, Create account), the page and a footer with Privacy, Terms, Safety and Support links.
 *     4. SIGNED OUT - sign-in, register, forgot/reset password, verify email and 2FA setup: a split screen with the illustrated landscape and the logo on one
 *        side and the form on the other.
 *   MENU: built from the pages that declare a `nav` entry (lib/page-registry.ts); the "＋ Mark" entry is shown as the big button instead. Icons are chosen by
 *   page address in NAV_ICONS. New pages appear in the menu automatically (with a generic pin icon unless NAV_ICONS names one).
 *   TOP SEARCH: typing 2 or more letters and pressing Enter opens /explore?tab=search&q=... (the Explore page reads these).
 *   BANNERS: an announcement from the admin team (info / warning / critical) and, for members whose email is not verified, a reminder with "Resend email".
 *
 * CONNECTS TO: lib/page-registry.ts, lib/auth.tsx, lib/endpoints.ts, components/HelpButton.tsx, ConsentBanner.tsx, Logo.tsx, Icon.tsx, HeroArt.tsx, ThemeControls.tsx.
 *
 * AI NOTE: Keep Layout free of page-specific data fetching. Add menu items by giving a page a `nav` entry, not by editing this file (except NAV_ICONS).
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { authApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { metaApi, usersApi } from "../lib/endpoints";
import { useInterval } from "../lib/hooks";
import { menuEntries } from "../lib/page-registry";
import ConsentBanner from "./ConsentBanner";
import HeroArt from "./HeroArt";
import HelpButton from "./HelpButton";
import Icon, { type IconName } from "./Icon";
import Logo from "./Logo";
import { ThemeToggle } from "./ThemeControls";
import { Avatar, Spinner } from "./ui";

const AUTH_PATHS = ["/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/two-factor-setup"];

const NAV_ICONS: Record<string, IconName> = {
  "/": "home",
  "/explore": "compass",
  "/my-marks": "bookmark",
  "/hunts": "trophy",
  "/map": "map",
  "/collections": "folder",
  "/notifications": "activity",
  "/activity": "activity",
  "/assistant": "sparkles",
  "/admin": "shield",
};

export default function Layout() {
  const { status, user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [unread, setUnread] = useState(0);
  const [announcement, setAnnouncement] = useState<{ message: string; level: "info" | "warning" | "critical" } | null>(null);
  const [resendState, setResendState] = useState<"idle" | "sending" | "sent">("idle");
  const [term, setTerm] = useState("");

  const authenticated = status === "authenticated";
  const items = menuEntries({ authenticated, admin: Boolean(user?.isAdmin) }).filter((entry) => entry.route.path !== "/marks/new");

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menuOpen]);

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

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = term.trim();
    if (text.length >= 2) navigate(`/explore?tab=search&q=${encodeURIComponent(text)}`);
  }

  async function resendVerification() {
    setResendState("sending");
    try {
      await authApi.resendVerification();
      setResendState("sent");
    } catch {
      setResendState("idle");
    }
  }

  const banners = (
    <>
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
    </>
  );

  /* ---------- 1. Starting up ---------- */
  if (status === "loading") {
    return (
      <div className="boot">
        <Logo size={64} />
        <Spinner label="Starting E Marks the Spot..." />
      </div>
    );
  }

  /* ---------- 4. Sign-in and recovery screens ---------- */
  if (!authenticated && AUTH_PATHS.includes(location.pathname)) {
    return (
      <div className="auth-split">
        <aside className="auth-hero" aria-label="E Marks the Spot">
          <HeroArt />
          <div className="auth-hero-copy">
            <Link to="/" aria-label="E Marks the Spot - home">
              <Logo size={52} layout="inline" />
            </Link>
            <h2>Discover. Explore. Remember.</h2>
            <p>Mark the places you have been, keep the photos and stories, join treasure hunts, and never lose a good memory again.</p>
          </div>
        </aside>
        <main className="auth-panel">
          <div className="auth-theme">
            <ThemeToggle />
          </div>
          <Outlet />
        </main>
      </div>
    );
  }

  /* ---------- 3. Signed out: public pages ---------- */
  if (!authenticated) {
    return (
      <div className="public-shell">
        {banners}
        <header className="public-top">
          <Link to="/" aria-label="E Marks the Spot - home">
            <Logo size={38} layout="inline" />
          </Link>
          <div className="public-actions">
            <ThemeToggle />
            <Link to="/login" className="btn btn-ghost">
              Sign in
            </Link>
            <Link to="/register" className="btn btn-primary">
              Create account
            </Link>
          </div>
        </header>
        <main className="public-main">
          <Outlet />
        </main>
        <footer className="site-footer">
          © {new Date().getFullYear()} E Marks the Spot. Mark the places you have been.{" "}
          <Link to="/privacy">Privacy</Link> · <Link to="/terms">Terms</Link> · <Link to="/safety">Safety</Link> · <Link to="/support">Support</Link>
        </footer>
      </div>
    );
  }

  /* ---------- 2. Signed in: the app shell ---------- */
  const displayName = user?.displayName ?? "Explorer";
  const username = user?.username ?? "";

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Sidebar">
        <Link to="/" className="sidebar-logo" aria-label="E Marks the Spot - home">
          <Logo size={50} />
        </Link>

        <Link to="/marks/new" className="btn btn-primary btn-block">
          <Icon name="plus" size={18} /> Mark a spot
        </Link>

        <nav className="side-nav" aria-label="Main navigation">
          {items.map(({ route }) => (
            <NavLink key={route.path} to={route.path} end={route.path === "/"} className={({ isActive }) => `side-link${isActive ? " active" : ""}`}>
              <Icon name={NAV_ICONS[route.path] ?? "pin"} />
              {route.nav?.label ?? route.title}
            </NavLink>
          ))}
        </nav>

        <div className="side-footer" ref={menuRef}>
          {menuOpen ? (
            <div className="user-menu-panel" role="menu">
              <Link to={`/u/${username}`} role="menuitem">
                <Icon name="user" size={18} /> My profile
              </Link>
              <Link to="/appearance" role="menuitem">
                <Icon name="droplet" size={18} /> Appearance
              </Link>
              <Link to="/notifications" role="menuitem">
                <Icon name="bell" size={18} /> Notifications
              </Link>
              <Link to="/settings" role="menuitem">
                <Icon name="sliders" size={18} /> Settings
              </Link>
              <Link to="/support" role="menuitem">
                <Icon name="bell" size={18} /> Support
              </Link>
              <Link to="/settings/my-data" role="menuitem">
                <Icon name="folder" size={18} /> My data
              </Link>
              <Link to="/legal" role="menuitem">
                <Icon name="shield" size={18} /> Privacy, terms and safety
              </Link>
              {user?.isAdmin ? (
                <Link to="/admin" role="menuitem">
                  <Icon name="shield" size={18} /> Admin panel
                </Link>
              ) : null}
              <button type="button" role="menuitem" onClick={() => void logout()}>
                <Icon name="logout" size={18} /> Sign out
              </button>
            </div>
          ) : null}
          <button type="button" className="user-card" onClick={() => setMenuOpen((open) => !open)} aria-expanded={menuOpen} aria-haspopup="menu">
            <Avatar person={{ displayName }} size={38} />
            <span className="user-card-text">
              <strong>{displayName}</strong>
              <small>@{username}</small>
            </span>
            <Icon name="chevronDown" size={16} />
          </button>
          <Link to="/settings" className="icon-btn" aria-label="Settings">
            <Icon name="sliders" />
          </Link>
        </div>
      </aside>

      <div className="workspace">
        {banners}
        <header className="topbar">
          <Link to="/" className="topbar-logo" aria-label="E Marks the Spot - home">
            <Logo size={34} layout="inline" />
          </Link>
          <form className="search" onSubmit={submitSearch} role="search">
            <Icon name="search" size={18} />
            <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search places, memories, or adventures..." aria-label="Search places, memories, or adventures" />
          </form>
          <div className="topbar-actions">
            <ThemeToggle />
            <Link to="/notifications" className="bell" aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ""}`}>
              <Icon name="bell" />
              {unread > 0 ? <span className="bell-badge">{unread > 99 ? "99+" : unread}</span> : null}
            </Link>
          </div>
        </header>

        <main className="content">
          <Outlet />
        </main>

        <footer className="site-footer">
          © {new Date().getFullYear()} E Marks the Spot. Mark the places you have been.{" "}
          <Link to="/privacy">Privacy</Link> · <Link to="/terms">Terms</Link> · <Link to="/safety">Safety</Link> · <Link to="/support">Support</Link>
        </footer>
      </div>

      <nav className="bottom-nav" aria-label="Quick navigation">
        <NavLink to="/" end className={({ isActive }) => `bottom-link${isActive ? " active" : ""}`}>
          <Icon name="home" size={22} />
          Home
        </NavLink>
        <NavLink to="/map" className={({ isActive }) => `bottom-link${isActive ? " active" : ""}`}>
          <Icon name="map" size={22} />
          Map
        </NavLink>
        <Link to="/marks/new" className="bottom-fab" aria-label="Mark a spot">
          <span className="circle">
            <Icon name="plus" size={26} />
          </span>
          Mark
        </Link>
        <NavLink to="/notifications" className={({ isActive }) => `bottom-link${isActive ? " active" : ""}`}>
          <Icon name="activity" size={22} />
          Activity
        </NavLink>
        <NavLink to={`/u/${username}`} className={({ isActive }) => `bottom-link${isActive ? " active" : ""}`}>
          <Icon name="user" size={22} />
          Profile
        </NavLink>
      </nav>

      <HelpButton />
      <ConsentBanner />
    </div>
  );
}

// File: web/src/components/Layout.tsx
// End of file