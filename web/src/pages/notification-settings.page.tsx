/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/notification-settings.page.tsx
 * STATUS: UPDATED FILE - adds a link card to the new "Email summary" page (/settings/email).
 *
 * PURPOSE:
 *   The Notification settings page (/settings/notifications): choose which notifications you receive.
 *
 * DETAILED EXPLANATION:
 *   Switches (all on by default): likes on your marks, comments and replies, reshares, new followers and follow requests, and treasure hunt news (invitations, starts, announcements).
 *   "Push notifications to my phone" turns pushes off while keeping the notifications inside the app.
 *   Changes are saved with the "Save" button and apply at once to everything that happens afterwards.
 *   SAFETY NOTICES CANNOT BE SWITCHED OFF: help alerts (someone near you or one of your contacts needs help), responses to your own "I am lost" alerts, and messages from the moderators
 *   are always delivered. The page says so.
 *   A second card links to the weekly EMAIL summary settings (off by default).
 *   The page is reached from the Activity page ("Notification settings").
 *
 * CONNECTS TO: lib/preferences-api.ts, components/ui.tsx; server/src/modules/preferences and lib/notify.ts; pages/email-settings.page.tsx.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Notice, PageHeader, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { preferencesApi, type NotificationSwitches, type Preferences } from "../lib/preferences-api";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/settings/notifications", access: "auth", title: "Notification settings" };

const SWITCHES: Array<{ key: keyof NotificationSwitches; title: string; text: string }> = [
  { key: "likes", title: "Likes", text: "When someone likes one of your marks." },
  { key: "comments", title: "Comments and replies", text: "When someone comments on your mark or replies to your comment." },
  { key: "reshares", title: "Reshares", text: "When someone reshares one of your public marks." },
  { key: "follows", title: "Followers", text: "New followers and follow requests." },
  { key: "hunts", title: "Treasure hunts", text: "Invitations, hunt starts and announcements from organisers." },
];

export default function NotificationSettingsPage() {
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    preferencesApi
      .get()
      .then(({ preferences }) => {
        if (!cancelled) setPrefs(preferences);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describeError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!prefs) return;
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const result = await preferencesApi.update({ pushEnabled: prefs.pushEnabled, notifications: prefs.notifications });
      setPrefs(result.preferences);
      setMessage("Saved. The change applies to everything from now on.");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Spinner label="Loading your notification settings..." />;

  return (
    <>
      <PageHeader
        title="Notification settings"
        subtitle="Choose what you hear about."
        actions={
          <Link to="/notifications" className="btn btn-secondary">
            Back to Activity
          </Link>
        }
      />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {message ? <Notice kind="ok">{message}</Notice> : null}

      {prefs ? (
        <form className="card settings-card" onSubmit={save}>
          {SWITCHES.map((s) => (
            <label className="checkbox-row" key={s.key}>
              <input
                type="checkbox"
                checked={prefs.notifications[s.key]}
                onChange={(e) => setPrefs({ ...prefs, notifications: { ...prefs.notifications, [s.key]: e.target.checked } })}
              />
              <span>
                <strong>{s.title}</strong>
                <br />
                <span className="muted small">{s.text}</span>
              </span>
            </label>
          ))}

          <div className="settings-row" style={{ borderBottom: 0, paddingBottom: 0 }}>
            <label className="checkbox-row">
              <input type="checkbox" checked={prefs.pushEnabled} onChange={(e) => setPrefs({ ...prefs, pushEnabled: e.target.checked })} />
              <span>
                <strong>Push notifications to my phone</strong>
                <br />
                <span className="muted small">When off, notifications still appear inside the app, but your phone is not alerted.</span>
              </span>
            </label>
          </div>

          <Notice kind="info">
            Safety notices are always delivered and cannot be switched off: help alerts near you or from your contacts, responses to your own "I am lost" alerts, and messages from the moderators.
          </Notice>

          <button type="submit" className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy}>
            {busy ? "Saving..." : "Save"}
          </button>
        </form>
      ) : null}

      <div className="card settings-card">
        <h2>Email</h2>
        <p className="muted" style={{ margin: 0 }}>A short weekly email about how your marks are doing. It is off until you turn it on.</p>
        <Link to="/settings/email" className="btn btn-secondary" style={{ justifySelf: "start" }}>
          Email summary settings
        </Link>
      </div>
    </>
  );
}

// File: web/src/pages/notification-settings.page.tsx
// End of file