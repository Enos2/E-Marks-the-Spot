/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/ui.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The small shared building blocks of every page of the website: loading spinner, popup window (Modal), round profile picture (Avatar),
 *   message boxes (Notice), empty-state panel, tabs, small label (Badge), "Load more" button, and the page title bar (PageHeader).
 *
 * DETAILED EXPLANATION:
 *   - Spinner: centred loading indicator; the text is read aloud by screen readers.
 *   - Modal: a popup over the page. It closes with the Escape key or a click outside, stops the page behind it from scrolling, and is
 *     announced to screen readers as a dialog.
 *   - Avatar: shows the person's picture, or their initials on a coloured circle when there is no picture.
 *   - Notice: a coloured message (kind = "error" | "ok" | "info" | "warn"); errors are announced to screen readers (role="alert").
 *   - EmptyState: icon + title + explanation + optional action, for lists with nothing in them yet.
 *   - Tabs: a row of buttons to switch between views; the active tab is marked for accessibility.
 *   - LoadMore: the button under paged lists; hides itself when there is no next page.
 *   All styles live in web/src/styles/components.css (imported here), which uses the colour variables of global.css, so dark mode works.
 *
 * AI NOTE: Add a new shared component here only when at least two pages need it. Keep these components free of data fetching.
 */
import { useEffect, type ReactNode } from "react";
import { initials } from "../lib/format";
import "../styles/components.css";

export function Spinner({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="center-screen" role="status" aria-live="polite">
      <div className="spinner" aria-hidden="true" />
      <span className="muted">{label}</span>
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  wide = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={`modal${wide ? " modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Avatar({ person, size = 36 }: { person: { displayName: string; avatarUrl?: string | null }; size?: number }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4) };
  if (person.avatarUrl) return <img className="avatar" style={style} src={person.avatarUrl} alt="" loading="lazy" />;
  return (
    <span className="avatar avatar-initials" style={style} aria-hidden="true">
      {initials(person.displayName)}
    </span>
  );
}

export function Notice({ kind = "info", children }: { kind?: "error" | "ok" | "info" | "warn"; children: ReactNode }) {
  return (
    <div className={`notice notice-${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="card empty-state">
      <div className="card-icon" aria-hidden="true">
        {icon}
      </div>
      <h2>{title}</h2>
      {children ? <p className="muted">{children}</p> : null}
      {action}
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ id: T; label: string }>;
  active: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === active}
          className={`tab${tab.id === active ? " active" : ""}`}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({ children, tone = "ok" }: { children: ReactNode; tone?: "ok" | "warn" | "danger" | "neutral" }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function LoadMore({ hasMore, loading, onClick }: { hasMore: boolean; loading?: boolean; onClick: () => void }) {
  if (!hasMore) return null;
  return (
    <div className="load-more">
      <button type="button" className="btn btn-secondary" onClick={onClick} disabled={loading}>
        {loading ? "Loading..." : "Load more"}
      </button>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle ? <p className="muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}

// File: web/src/components/ui.tsx
// End of file