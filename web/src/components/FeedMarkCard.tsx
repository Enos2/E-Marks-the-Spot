/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/FeedMarkCard.tsx
 * STATUS: UPDATED FILE (E-Rank v2) - reports impressions (card mostly visible for about a second) and opens (a click on the card) so the ranking can learn.
 *
 * PURPOSE:
 *   A mark card for the ranked feed: the normal card plus a small "why you are seeing this" line and a "Show less" menu that lets the member steer their feed.
 *
 * DETAILED EXPLANATION:
 *   - The line under the card shows the reason from the server ("From someone you follow", "Near you", "Trending now", "New explorer to discover" ...). Reasons never name people.
 *   - "Show less" opens a small menu: Hide this mark, Show less from @author, Show less of <category> marks. The choice is saved on the account and the card collapses into a one-line
 *     confirmation with an Undo button. Choices can also be reviewed and removed in Settings -> My feed.
 *   - Your own marks do not offer "Show less from author".
 *   - LEARNING SIGNALS: when at least half of the card has been on screen for one second, one "shown" report is queued; when the member clicks a link inside the card, one "opened" report
 *     is queued (see lib/feed-events.ts). They are sent in batches and hold no personal data on the server.
 *
 * CONNECTS TO: components/MarkCard.tsx, lib/feed-api.ts, lib/feed-events.ts, lib/format.ts, lib/auth.tsx.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { feedApi, type FeedItem, type FeedbackChoice } from "../lib/feed-api";
import { trackImpression, trackOpen } from "../lib/feed-events";
import { CATEGORY_LABEL } from "../lib/format";
import MarkCard from "./MarkCard";

export default function FeedMarkCard({ item }: { item: FeedItem }) {
  const { user } = useAuth();
  const { mark } = item;
  const [menuOpen, setMenuOpen] = useState(false);
  const [done, setDone] = useState<{ choice: FeedbackChoice; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = cardRef.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    let timer: number | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry && entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          if (timer === undefined) timer = window.setTimeout(() => trackImpression(mark.id), 1000);
        } else if (timer !== undefined) {
          window.clearTimeout(timer);
          timer = undefined;
        }
      },
      { threshold: [0.5] },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [mark.id]);

  async function choose(choice: FeedbackChoice, text: string) {
    setBusy(true);
    setError(null);
    try {
      await feedApi.feedback.add(choice);
      setDone({ choice, text });
      setMenuOpen(false);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!done) return;
    setBusy(true);
    try {
      await feedApi.feedback.undo(done.choice);
      setDone(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="card row" style={{ justifyContent: "space-between" }}>
        <span className="muted">✓ {done.text}</span>
        <button type="button" className="btn btn-secondary" onClick={() => void undo()} disabled={busy}>
          Undo
        </button>
      </div>
    );
  }

  const categoryName = CATEGORY_LABEL[mark.category] ?? mark.category;

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div
        ref={cardRef}
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest("a")) trackOpen(mark.id);
        }}
      >
        <MarkCard mark={mark} />
      </div>
      <div className="spread small" style={{ position: "relative" }}>
        <span className="muted">{item.why ?? ""}</span>
        <button type="button" className="btn btn-ghost" onClick={() => setMenuOpen((open) => !open)} aria-expanded={menuOpen} aria-haspopup="menu">
          Show less ▾
        </button>
        {menuOpen ? (
          <div className="user-menu-panel" role="menu" style={{ bottom: "auto", top: "calc(100% + 4px)", left: "auto", minWidth: 240, zIndex: 10 }}>
            <button type="button" role="menuitem" disabled={busy} onClick={() => void choose({ kind: "hide_mark", target: mark.id }, "We will not show this mark again.")}>
              Hide this mark
            </button>
            {user && mark.owner.id !== user.id ? (
              <button type="button" role="menuitem" disabled={busy} onClick={() => void choose({ kind: "less_author", target: mark.owner.id }, `We will show less from @${mark.owner.username}.`)}>
                Show less from @{mark.owner.username}
              </button>
            ) : null}
            <button type="button" role="menuitem" disabled={busy} onClick={() => void choose({ kind: "less_category", target: mark.category }, `We will show fewer ${categoryName} marks.`)}>
              Show less of {categoryName} marks
            </button>
            <Link to="/settings/feed" role="menuitem">
              Manage my feed
            </Link>
          </div>
        ) : null}
      </div>
      {error ? <span className="small" style={{ color: "var(--danger-text)" }}>{error}</span> : null}
    </div>
  );
}

// File: web/src/components/FeedMarkCard.tsx
// End of file