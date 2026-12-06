/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/feed-preferences.page.tsx
 * STATUS: UPDATED FILE (E-Rank v2) - adds the "Your picks" card (the interest picker) and keeps the learned part and the "show less" choices.
 *
 * PURPOSE:
 *   The "My feed" page (/settings/feed): see and control how the feed is personalised.
 *
 * DETAILED EXPLANATION:
 *   - HOW IT WORKS: a short plain explanation of what influences the feed (people you follow, what you like, save and comment on, what is new and popular, what other people respond to,
 *     and what is near you when you share your location) and what never does (nobody pays to be shown, your location is never stored, and nobody can see what you looked at).
 *   - YOUR PICKS: the categories and topics you chose in "What do you enjoy?", editable at any time.
 *   - WHAT THE FEED LEARNED: the categories and tags it thinks you like, as small bars. "Forget what the feed learned" erases the LEARNED part and makes the feed ignore everything you did
 *     before now (your picks stay).
 *   - YOUR "SHOW LESS" CHOICES: every mark you hid, author you asked to see less of, and category or tag you muted, each with a Remove button.
 *   Only the member can see this page's data.
 *
 * CONNECTS TO: lib/feed-api.ts, components/InterestPicker.tsx, lib/format.ts, components/ui.tsx.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import InterestPicker from "../components/InterestPicker";
import { Notice, PageHeader, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { feedApi, type FeedbackItem } from "../lib/feed-api";
import { CATEGORY_LABEL } from "../lib/format";
import { useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/settings/feed", access: "auth", title: "My feed" };

function describeChoice(item: FeedbackItem): string {
  if (item.kind === "hide_mark") return item.markTitle ? `Hidden mark: ${item.markTitle}` : "Hidden mark (no longer available)";
  if (item.kind === "less_author") return `Show less from @${item.authorUsername ?? "unknown"}`;
  if (item.kind === "less_category") return `Show less of ${CATEGORY_LABEL[item.target] ?? item.target} marks`;
  return `Show less of #${item.target}`;
}

export default function FeedPreferencesPage() {
  const interests = useAsync(() => feedApi.interests.get(), []);
  const choices = useAsync(() => feedApi.feedback.list(), []);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function forget() {
    if (!window.confirm("Forget what the feed learned about you? The feed will ignore everything you did before now. Your picks stay.")) return;
    setBusy(true);
    setError(null);
    try {
      await feedApi.interests.forget();
      setMessage("Done. The feed starts learning again from now on.");
      interests.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: FeedbackItem) {
    setError(null);
    try {
      await feedApi.feedback.undo({ kind: item.kind, target: item.target });
      choices.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <>
      <PageHeader
        title="My feed"
        subtitle="See what shapes your Home feed, and take control."
        actions={
          <Link to="/" className="btn btn-secondary">
            Back to Home
          </Link>
        }
      />
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="card settings-card">
        <h2>How your feed is chosen</h2>
        <p className="muted" style={{ margin: 0 }}>
          Your Home feed mixes: marks from people you follow, marks similar to what you like, save and comment on, what is new and popular right now, what other people respond to when it is
          shown to them, and, if you share your location, places near you. New explorers get reserved spots so everyone has a chance. Nobody can pay to be shown, marks with a hidden location
          never use their real position, your location is never stored, and what other people looked at is never recorded against their name.
        </p>
      </div>

      <InterestPicker mode="settings" onSaved={() => interests.reload()} />

      <div className="card settings-card">
        <h2>What the feed learned about you</h2>
        {interests.loading && !interests.data ? <Spinner label="Loading..." /> : null}
        {interests.error ? <Notice kind="error">{interests.error}</Notice> : null}
        {interests.data && interests.data.categories.length === 0 && interests.data.tags.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Nothing yet. Pick what you enjoy above, or like, comment on or save a few marks, and the feed will learn what you enjoy.</p>
        ) : null}
        {interests.data?.categories.map((c) => (
          <div className="row" style={{ flexWrap: "nowrap" }} key={c.key}>
            <span style={{ width: 120 }}>{CATEGORY_LABEL[c.key] ?? c.key}</span>
            <div className="progress" style={{ flex: 1 }}>
              <span style={{ width: `${Math.round(c.weight * 100)}%` }} />
            </div>
          </div>
        ))}
        {interests.data && interests.data.tags.length > 0 ? (
          <div className="row">
            {interests.data.tags.slice(0, 15).map((t) => (
              <span className="chip" key={t.key}>
                #{t.key}
              </span>
            ))}
          </div>
        ) : null}
        <button type="button" className="btn btn-danger" style={{ justifySelf: "start" }} onClick={() => void forget()} disabled={busy}>
          Forget what the feed learned
        </button>
      </div>

      <div className="card settings-card">
        <h2>Your “show less” choices</h2>
        {choices.loading && !choices.data ? <Spinner label="Loading..." /> : null}
        {choices.data && choices.data.items.length === 0 ? <p className="muted" style={{ margin: 0 }}>You have not asked to see less of anything.</p> : null}
        {choices.data?.items.map((item) => (
          <div className="settings-row" key={item.id}>
            <span>{describeChoice(item)}</span>
            <button type="button" className="btn btn-secondary" onClick={() => void remove(item)}>
              Remove
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

// File: web/src/pages/feed-preferences.page.tsx
// End of file