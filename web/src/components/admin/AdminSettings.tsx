/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/AdminSettings.tsx
 * STATUS: UPDATED FILE - adds the "Background jobs" panel (status, history and "Run now") for roles with the system.manage permission.
 *
 * PURPOSE:
 *   The admin "Settings" section: the few switches the team controls without touching the server, the cleanup job, the background jobs, and a clear picture of roles and admins.
 *
 * DETAILED EXPLANATION:
 *   PANELS (each checks its own permission and says so when the admin's role does not allow it)
 *     AI ASSISTANT (ai.configure)   switch the AI helpers on or off for everyone, and set how many requests each member may make per day. Shows whether the server has an AI key and which
 *                                   model it uses. The change applies within seconds.
 *     ANNOUNCEMENT (settings.manage) a banner shown at the top of the website and app: on/off, the message (up to 300 characters) and its level (info, warning, critical).
 *     MAINTENANCE (system.manage)    "Run cleanup now" runs the housekeeping job that also runs by itself every hour (expired sessions and tokens, old notifications, unused uploads, trashed
 *                                   marks and hunts and deleted accounts after 30 days, hunts past their end time, stale help alerts). It reports how many items each step handled (-1 = that step failed).
 *     BACKGROUND JOBS (system.manage) the scheduled jobs (feed counter roll-up, cleanup of old counters, weekly email summary): last run, next run, errors, history and "Run now".
 *     ROLES AND ADMINS (any admin)   the roles with their rank and permissions, and the admin accounts with their role, last sign-in and whether two-factor login is on.
 *   Every change is written to the audit log.
 *
 * CONNECTS TO: lib/endpoints.ts (adminApi settings / aiSettings / setAiSettings / setAnnouncement / runMaintenance / roles / admins), components/admin/AdminContext.tsx, components/admin/JobsPanel.tsx.
 */
import { useState, type FormEvent } from "react";
import { describeError } from "../../lib/api";
import { adminApi } from "../../lib/endpoints";
import { timeAgo } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { Notice, Spinner } from "../ui";
import { useAdmin } from "./AdminContext";
import JobsPanel from "./JobsPanel";
import "../../styles/admin.css";

function AiPanel() {
  const ai = useAsync(() => adminApi.aiSettings(), []);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [limit, setLimit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const current = ai.data?.settings;
  const isEnabled = enabled ?? current?.enabled ?? true;
  const dailyLimit = limit ?? String(current?.dailyLimitPerUser ?? 30);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const n = Number(dailyLimit);
    if (!Number.isInteger(n) || n < 0 || n > 1000) return setError("The daily limit must be a whole number from 0 to 1000.");
    setBusy(true);
    try {
      await adminApi.setAiSettings({ enabled: isEnabled, dailyLimitPerUser: n });
      setMessage("AI settings saved.");
      ai.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card settings-card" onSubmit={save}>
      <h2>AI assistant</h2>
      {ai.loading && !ai.data ? <Spinner label="Loading..." /> : null}
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {ai.data ? (
        <>
          <p className="muted small" style={{ margin: 0 }}>
            AI key on the server: <strong>{ai.data.keyConfigured ? "present" : "missing (the AI cannot work until it is added)"}</strong> · model: {ai.data.model}
          </p>
          <label className="checkbox-row">
            <input type="checkbox" checked={isEnabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span>
              <strong>AI helpers are switched on</strong>
            </span>
          </label>
          <div className="field">
            <label htmlFor="ai-limit">Requests each member may make per day (0 turns it off for everyone)</label>
            <input id="ai-limit" type="number" min={0} max={1000} value={dailyLimit} onChange={(e) => setLimit(e.target.value)} />
          </div>
          <button type="submit" className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy}>
            {busy ? "Saving..." : "Save AI settings"}
          </button>
        </>
      ) : null}
    </form>
  );
}

function AnnouncementPanel() {
  const settings = useAsync(() => adminApi.settings(), []);
  const [active, setActive] = useState<boolean | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [level, setLevel] = useState<"info" | "warning" | "critical" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const stored = settings.data?.items.find((s) => s.key === "announcement")?.value as { active?: boolean; message?: string; level?: "info" | "warning" | "critical" } | undefined;
  const isActive = active ?? stored?.active ?? false;
  const body = text ?? stored?.message ?? "";
  const lvl = level ?? stored?.level ?? "info";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (isActive && !body.trim()) return setError("An active announcement needs a message.");
    setBusy(true);
    try {
      await adminApi.setAnnouncement({ active: isActive, message: body.trim(), level: lvl });
      setMessage(isActive ? "The announcement is live." : "The announcement is switched off.");
      settings.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card settings-card" onSubmit={save}>
      <h2>Announcement banner</h2>
      {settings.loading && !settings.data ? <Spinner label="Loading..." /> : null}
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      <label className="checkbox-row">
        <input type="checkbox" checked={isActive} onChange={(e) => setActive(e.target.checked)} />
        <span>
          <strong>Show the banner to everyone</strong>
        </span>
      </label>
      <div className="field">
        <label htmlFor="ann-text">Message (up to 300 characters)</label>
        <input id="ann-text" type="text" maxLength={300} value={body} onChange={(e) => setText(e.target.value)} placeholder="Scheduled maintenance tonight at 22:00" />
      </div>
      <div className="field">
        <label htmlFor="ann-level">Level</label>
        <select id="ann-level" value={lvl} onChange={(e) => setLevel(e.target.value as "info" | "warning" | "critical")}>
          <option value="info">Information</option>
          <option value="warning">Warning</option>
          <option value="critical">Critical</option>
        </select>
      </div>
      <button type="submit" className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy}>
        {busy ? "Saving..." : "Save announcement"}
      </button>
    </form>
  );
}

function MaintenancePanel() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Record<string, number> | null>(null);

  async function run() {
    setError(null);
    setBusy(true);
    try {
      setReport((await adminApi.runMaintenance()).report);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card settings-card">
      <h2>Maintenance</h2>
      <p className="muted" style={{ margin: 0 }}>The cleanup job runs by itself every hour. You can run it now. It is safe to run any time.</p>
      {error ? <Notice kind="error">{error}</Notice> : null}
      <button type="button" className="btn btn-secondary" style={{ justifySelf: "start" }} onClick={() => void run()} disabled={busy}>
        {busy ? "Running..." : "Run cleanup now"}
      </button>
      {report ? (
        <ul className="fact-list">
          {Object.entries(report).map(([step, count]) => (
            <li key={step}>
              <span className="muted">{step}</span>
              <strong>{count === -1 ? "failed (see server log)" : count}</strong>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function RolesPanel() {
  const admin = useAdmin();
  const admins = useAsync(() => adminApi.admins(), []);

  return (
    <>
      <div className="card settings-card">
        <h2>Roles and permissions</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Role</th>
                <th>Rank</th>
                <th>Permissions</th>
              </tr>
            </thead>
            <tbody>
              {admin.roles.map((r) => (
                <tr key={r.name}>
                  <td>
                    <strong>{r.name.replace("_", " ")}</strong>
                    {r.description ? <div className="muted small">{r.description}</div> : null}
                  </td>
                  <td>{r.rank}</td>
                  <td>
                    {r.permissions.length === 0 ? <span className="muted small">none</span> : null}
                    {r.permissions.map((p) => (
                      <span className="perm-chip" key={p}>
                        {p}
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small" style={{ margin: 0 }}>A person can only manage accounts of lower rank, and can only give roles below their own rank.</p>
      </div>

      <div className="card settings-card">
        <h2>Admin accounts</h2>
        {admins.loading && !admins.data ? <Spinner label="Loading..." /> : null}
        {admins.error ? <Notice kind="error">{admins.error}</Notice> : null}
        {admins.data?.items.map((a) => (
          <div className="settings-row" key={a.id}>
            <div>
              <strong>{a.displayName}</strong> <span className="muted">@{a.username}</span>
              <div className="muted small">
                {a.role.replace("_", " ")} (rank {a.rank}) · {a.status} · last sign-in {a.lastLoginAt ? timeAgo(a.lastLoginAt) : "never"}
              </div>
            </div>
            {a.twoFactorEnabled ? <span className="badge">2FA on</span> : <span className="badge badge-warn">2FA off</span>}
          </div>
        ))}
      </div>
    </>
  );
}

export default function AdminSettings() {
  const admin = useAdmin();
  return (
    <div className="stack">
      {admin.can("ai.configure") ? <AiPanel /> : <Notice kind="info">AI settings need the ai.configure permission.</Notice>}
      {admin.can("settings.manage") ? <AnnouncementPanel /> : <Notice kind="info">The announcement banner needs the settings.manage permission.</Notice>}
      {admin.can("system.manage") ? <MaintenancePanel /> : <Notice kind="info">Maintenance needs the system.manage permission.</Notice>}
      {admin.can("system.manage") ? <JobsPanel /> : <Notice kind="info">Background jobs need the system.manage permission.</Notice>}
      <RolesPanel />
    </div>
  );
}

// File: web/src/components/admin/AdminSettings.tsx
// End of file