/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/unsubscribe.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The page behind the "Turn it off" link in the weekly summary email (/unsubscribe?token=...). It works for anyone holding the link, WITHOUT signing in.
 *
 * DETAILED EXPLANATION:
 *   The page shows one button, "Turn off the weekly summary". Only a click on the button calls the server. This matters: some email programs open every link in a message to scan it, and
 *   that must not switch the summary off by accident. The token in the link carries a signature made by the server, so it cannot be forged for another person. After a good click the page
 *   confirms, and tells signed-in members where to change the setting later; a bad or damaged link gets a clear message.
 *
 * CONNECTS TO: lib/digest-api.ts, components/ui.tsx.
 */
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Notice, PageHeader } from "../components/ui";
import { describeError } from "../lib/api";
import { digestApi } from "../lib/digest-api";
import type { PageRoute } from "../lib/page-registry";

export const route: PageRoute = { path: "/unsubscribe", access: "public", title: "Unsubscribe" };

export default function UnsubscribePage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function unsubscribe() {
    setBusy(true);
    setError(null);
    try {
      await digestApi.unsubscribe(token);
      setDone(true);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Weekly summary" subtitle="Stop receiving the weekly email about your marks." />
      <div className="card stack" style={{ maxWidth: 520 }}>
        {done ? (
          <>
            <Notice kind="ok">Done. You will not get the weekly summary any more.</Notice>
            <p className="muted" style={{ margin: 0 }}>
              If you change your mind, sign in and open Settings, then Notification settings, then Email summary.
            </p>
            <Link to="/" className="btn btn-primary" style={{ justifySelf: "start" }}>
              Go to E Marks the Spot
            </Link>
          </>
        ) : token.length < 40 ? (
          <Notice kind="error">This link looks damaged. Open the email again and use the link at the bottom, or sign in and change the setting in Settings.</Notice>
        ) : (
          <>
            <p style={{ margin: 0 }}>Do you want to stop the weekly summary email?</p>
            {error ? <Notice kind="error">{error}</Notice> : null}
            <button type="button" className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy} onClick={() => void unsubscribe()}>
              {busy ? "Working..." : "Turn off the weekly summary"}
            </button>
          </>
        )}
      </div>
    </>
  );
}

// File: web/src/pages/unsubscribe.page.tsx
// End of file