/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/Layout.tsx
 * STATUS: UPDATED FILE - the whole frame (menu, user menu, top bar, banners, footers, bottom bar, sign-in screens) is available in English and Kiswahili, with a language switch in the top bars.
 *
 * PURPOSE:
 *   The page frame of the E Marks the Spot website. It chooses the right frame for who is looking, and puts every page inside it.
 *
 * DETAILED EXPLANATION:
 *   FOUR FRAMES
 *     1. Starting up (session check): the logo and a spinner, so nothing flashes.
 *     2. SIGNED IN - the app shell: a SIDEBAR on the left (logo, a big "Mark a spot" button, the menu, and at the bottom the person's card with a pop-up menu:
 *        My profile, Appearance, Notifications, Settings, Support, My data, Privacy terms and safety, Admin panel for admins, Sign out), a TOP BAR (search, language switch, theme toggle,
 *        notification bell with the unread number), the page content, and the always-there "I am lost" button. On a PHONE the sidebar is replaced by a bottom bar: Home, Map, a round Mark button,
 *        Activity (notifications) and Profile. If the member has not accepted the CURRENT Terms, a window asks them to (components/ConsentBanner.tsx).
 *     3. SIGNED OUT - public pages: a simple top bar (logo, language switch, theme toggle, Sign in, Create account), the page and a footer with Privacy, Terms, Safety and Support links.
 *     4. SIGNED OUT - sign-in, register, forgot/reset password, verify email and 2FA setup: a split screen with the illustrated landscape and the logo on one
 *        side and the form on the other (with the language switch and theme toggle).
 *   MENU: built from the pages that declare a `nav` entry (lib/page-registry.ts); the "＋ Mark" entry is shown as the big button instead. Icons are chosen by
 *   page address in NAV_ICONS. New pages appear in the menu automatically (with a generic pin icon unless NAV_ICONS names one). The label of each menu item is translated by t() using its English label.
 *   TOP SEARCH: typing 2 or more letters and pressing Enter opens /explore?tab=search&q=... (the Explore page reads these).
 *   BANNERS: an announcement from the admin team (info / warning / critical, written by the admin so not translated) and, for members whose email is not verified, a reminder with "Resend email".
 *   LANGUAGE: English and Kiswahili (lib/i18n.tsx). Texts without a translation stay in English.
 *
 * CONNECTS TO: lib/page-registry.ts, lib/auth.tsx, lib/endpoints.ts, lib/i18n.tsx, components/HelpButton.tsx, ConsentBanner.tsx, LanguageSwitch.tsx, Logo.tsx, Icon.tsx, HeroArt.tsx, ThemeControls.tsx.
 *
 * AI NOTE: Keep Layout free of page-specific data fetching. Add menu items by giving a page a `nav` entry, not by editing this file (except NAV_ICONS). When a menu label is new, add its Swahili to lib/i18n-sw.ts.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { authApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { metaApi, usersApi } from "../lib/endpoints";
import { useInterval } from "../lib/hooks";
import { useI18n } from "../lib/i18n";
import { menuEntries } from "../lib/page-registry";
import ConsentBanner from "./ConsentBanner";
import HeroArt from "./HeroArt";
import HelpButton from "./HelpButton";
import Icon, { type IconName } from "./Icon";
import LanguageSwitch from "./LanguageSwitch";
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
  const { t } = useI18n();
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
  const year = new Date().getFullYear();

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
          {t("Please verify your email address. We sent you a link.")}
          {resendState === "sent" ? (
            <span> {t("Sent! Check your inbox.")}</span>
          ) : (
            <button type="button" className="btn btn-secondary" onClick={() => void resendVerification()} disabled={resendState === "sending"}>
              {resendState === "sending" ? t("Sending...") : t("Resend email")}
            </button>
          )}
        </div>
      ) : null}
    </>
  );

  const footer = (
    <footer className="site-footer">
      {t("© {year} E Marks the Spot. Mark the places you have been.", { year })}{" "}
      <Link to="/privacy">{t("Privacy")}</Link> · <Link to="/terms">{t("Terms")}</Link> · <Link to="/safety">{t("Safety")}</Link> · <Link to="/support">{t("Support")}</Link>
    </footer>
  );

  /* ---------- 1. Starting up ---------- */
  if (status === "loading") {
    return (
      <div className="boot">
        <Logo size={64} />
        <Spinner label={t("Starting E Marks the Spot...")} />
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
            <h2>{t("Discover. Explore. Remember.")}</h2>
            <p>{t("Mark the places you have been, keep the photos and stories, join treasure hunts, and never lose a good memory again.")}</p>
          </div>
        </aside>
        <main className="auth-panel">
          <div className="auth-theme" style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <LanguageSwitch />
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
            <LanguageSwitch />
            <ThemeToggle />
            <Link to="/login" className="btn btn-ghost">
              {t("Sign in")}
            </Link>
            <Link to="/register" className="btn btn-primary">
              {t("Create account")}
            </Link>
          </div>
        </header>
        <main className="public-main">
          <Outlet />
        </main>
        {footer}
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
          <Icon name="plus" size={18} /> {t("Mark a spot")}
        </Link>

        <nav className="side-nav" aria-label="Main navigation">
          {items.map(({ route }) => (
            <NavLink key={route.path} to={route.path} end={route.path === "/"} className={({ isActive }) => `side-link${isActive ? " active" : ""}`}>
              <Icon name={NAV_ICONS[route.path] ?? "pin"} />
              {t(route.nav?.label ?? route.title)}
            </NavLink>
          ))}
        </nav>

        <div className="side-footer" ref={menuRef}>
          {menuOpen ? (
            <div className="user-menu-panel" role="menu">
              <Link to={`/u/${username}`} role="menuitem">
                <Icon name="user" size={18} /> {t("My profile")}
              </Link>
              <Link to="/appearance" role="menuitem">
                <Icon name="droplet" size={18} /> {t("Appearance")}
              </Link>
              <Link to="/notifications" role="menuitem">
                <Icon name="bell" size={18} /> {t("Notifications")}
              </Link>
              <Link to="/settings" role="menuitem">
                <Icon name="sliders" size={18} /> {t("Settings")}
              </Link>
              <Link to="/support" role="menuitem">
                <Icon name="bell" size={18} /> {t("Support")}
              </Link>
              <Link to="/settings/my-data" role="menuitem">
                <Icon name="folder" size={18} /> {t("My data")}
              </Link>
              <Link to="/legal" role="menuitem">
                <Icon name="shield" size={18} /> {t("Privacy, terms and safety")}
              </Link>
              {user?.isAdmin ? (
                <Link to="/admin" role="menuitem">
                  <Icon name="shield" size={18} /> {t("Admin panel")}
                </Link>
              ) : null}
              <button type="button" role="menuitem" onClick={() => void logout()}>
                <Icon name="logout" size={18} /> {t("Sign out")}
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
          <Link to="/settings" className="icon-btn" aria-label={t("Settings")}>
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
            <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t("Search places, memories, or adventures...")} aria-label={t("Search places, memories, or adventures")} />
          </form>
          <div className="topbar-actions">
            <LanguageSwitch />
            <ThemeToggle />
            <Link to="/notifications" className="bell" aria-label={unread > 0 ? t("Notifications, {n} unread", { n: unread }) : t("Notifications")}>
              <Icon name="bell" />
              {unread > 0 ? <span className="bell-badge">{unread > 99 ? "99+" : unread}</span> : null}
            </Link>
          </div>
        </header>

        <main className="content">
          <Outlet />
        </main>

        {footer}
      </div>

      <nav className="bottom-nav" aria-label="Quick navigation">
        <NavLink to="/" end className={({ isActive }) => `bottom-link${isActive ? " active" : ""}`}>
          <Icon name="home" size={22} />
          {t("Home")}
        </NavLink>
        <NavLink to="/map" className={({ isActive }) => `bottom-link${isActive ? " active" : ""}`}>
          <Icon name="map" size={22} />
          {t("Map")}
        </NavLink>
        <Link to="/marks/new" className="bottom-fab" aria-label={t("Mark a spot")}>
          <span className="circle">
            <Icon name="plus" size={26} />
          </span>
          {t("Mark")}
        </Link>
        <NavLink to="/notifications" className={({ isActive }) => `bottom-link${isActive ? " active" : ""}`}>
          <Icon name="activity" size={22} />
          {t("Activity")}
        </NavLink>
        <NavLink to={`/u/${username}`} className={({ isActive }) => `bottom-link${isActive ? " active" : ""}`}>
          <Icon name="user" size={22} />
          {t("Profile")}
        </NavLink>
      </nav>

      <HelpButton />
      <ConsentBanner />
    </div>
  );
}

// File: web/src/components/Layout.tsx
// End of file