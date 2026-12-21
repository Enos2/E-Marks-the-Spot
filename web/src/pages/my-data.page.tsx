/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/my-data.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "My data" page (/settings/my-data): download everything the newer features store about you, and see where the rest of your data is.
 *
 * DETAILED EXPLANATION:
 *   - One button builds a JSON file from the server with: the Terms versions you accepted, your business listings and pictures, your payments (amount, plan, receipt number, last 4 digits of the phone),
 *     your Plus membership, the weekly summary setting, the feed interests and "show less" choices, your support messages, your collections and the invite code you used. Nothing about other people.
 *   - The page also explains that your profile, marks and comments are in the other file (Settings, Download my data), and links to delete your account.
 *   - Limited to 5 downloads an hour.
 *
 * CONNECTS TO: lib/launch-api.ts (myDataApi), components/ui.tsx.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Notice, PageHeader } from "../components/ui";
import { describeError } from "../lib/api";
import { myDataApi } from "../lib/launch-api";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/settings/my-data", access: "auth", title: "My data" };

export default function MyDataPage() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const data = await myDataApi.get();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "emarksthespot-my-data.json";
      link.click();
      URL.revokeObjectURL(url);
      setMessage("Your file was downloaded.");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="My data" subtitle="You can always see and download what we keep about you." />
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      <div className="card settings-card">
        <h2>Download</h2>
        <p className="muted" style={{ margin: 0 }}>
          This file contains the Terms you accepted, your business listings and pictures, your payments and Plus membership, your weekly summary setting, your feed interests and choices, your support
          messages, your collections and the invite code you used. It contains nothing about other people.
        </p>
        <button type="button" className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy} onClick={() => void download()}>
          {busy ? "Preparing..." : "Download this file"}
        </button>
      </div>
      <div className="card settings-card">
        <h2>The rest of your data</h2>
        <p className="muted" style={{ margin: 0 }}>
          Your profile, marks, photos, comments and other older data are in the file from <Link to="/settings">Settings, Download my data</Link>. You can also delete your account there. Payment records
          are kept for the accounting period even after an account is deleted, without your name attached (see the <Link to="/privacy">Privacy Policy</Link>).
        </p>
      </div>
    </>
  );
}

// File: web/src/pages/my-data.page.tsx
// End of file