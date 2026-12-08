/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/email-settings.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "Email summary" page (/settings/email): turn the weekly summary email on or off, and send yourself a sample.
 *
 * DETAILED EXPLANATION:
 *   - The weekly summary is OFF until the member turns it on. When on, a short email arrives on Monday mornings (Nairobi time) saying how the member's marks did last week:
 *     how often they were shown and opened, the likes, comments, reshares and saves from other explorers, new followers and unread notifications. It contains no names of other people.
 *   - It is sent only if there is something to report, and only to a verified email address. If the email is not verified the page says so and the switch is disabled.
 *   - "Send me a sample now" sends the summary to the member's own email at once (even if there is nothing new), to check that emails arrive. Three samples a day at most.
 *   - Every email has a link to switch it off again.
 *
 * CONNECTS TO: lib/digest-api.ts, components/ui.tsx.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Notice, PageHeader, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { digestApi } from "../lib/digest-api";
import { formatDateTime } from "../lib/format";
import { useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/settings/email", access: "auth", title: "Email summary" };

export default function EmailSettingsPage() {
  const state = useAsync(() => digestApi.get(), []);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(enabled: boolean) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await digestApi.set(enabled);
      setMessage(enabled ? "The weekly summary is on." : "The weekly summary is off.");
      state.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function sample() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await digestApi.sendTest();
      setMessage("A sample was sent to your email address. It can take a minute to arrive.");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const data = state.data;

  return (
    <>
      <PageHeader
        title="Email summary"
        subtitle="One short email a week about how your marks are doing."
        actions={
          <Link to="/settings/notifications" className="btn btn-secondary">
            Back to notification settings
          </Link>
        }
      />
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {state.loading && !data ? <Spinner label="Loading..." /> : null}
      {state.error ? <Notice kind="error">{state.error}</Notice> : null}

      {data ? (
        <div className="card settings-card">
          <h2>Weekly summary</h2>
          <p className="muted" style={{ margin: 0 }}>
            On Monday mornings (Nairobi time) we email you how your marks did last week: how often they were shown and opened, likes, comments, reshares and saves from other explorers, new
            followers and unread notifications. It never names other people, and it is only sent when there is something to report. Every email has a link to turn it off.
          </p>
          {!data.emailVerified ? <Notice kind="warn">Your email address is not verified yet, so the summary cannot be sent. Verify it first (see the banner at the top of the page).</Notice> : null}
          <label className="checkbox-row">
            <input type="checkbox" checked={data.enabled} disabled={busy || !data.emailVerified} onChange={(e) => void toggle(e.target.checked)} />
            <span>
              <strong>Send me the weekly summary</strong>
              <br />
              <span className="muted small">{data.lastSentAt ? `Last sent ${formatDateTime(data.lastSentAt)}.` : "Nothing sent yet."}</span>
            </span>
          </label>
          <div>
            <button type="button" className="btn btn-secondary" disabled={busy || !data.emailVerified} onClick={() => void sample()}>
              Send me a sample now
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

// File: web/src/pages/email-settings.page.tsx
// End of file