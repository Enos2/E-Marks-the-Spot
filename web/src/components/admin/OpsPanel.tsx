/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/OpsPanel.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin "Operations" section: is email flowing, and what is going wrong on the server?
 *
 * DETAILED EXPLANATION:
 *   EMAIL QUEUE: numbers for emails waiting, being retried, dead (gave up) and sent in the last 24 hours, and how long the oldest waiting email has been waiting (a growing number means the email
 *   provider has a problem or the email worker is not running). "Process now" sends what is due. DEAD emails (recipient masked, subject, how many tries, the last error) can be retried or
 *   cancelled; a cancelled email is wiped. Nothing here shows an email's text.
 *   ERRORS: unexpected server errors, grouped (the same bug counts up instead of repeating): type, a scrubbed message, the code location, the route, how many times, first and last seen and the
 *   request id to search for in the server log. Mark one as Resolved (it reopens by itself if it happens again), Ignored, or Open. Filter by status.
 *   Needs the system.manage permission; the server checks again. Every action is recorded in the audit log.
 *
 * CONNECTS TO: lib/admin-ops-api.ts, lib/format.ts, components/ui.tsx, styles/admin.css.
 */
import { useState } from "react";
import { describeError } from "../../lib/api";
import { adminOpsApi, type ErrorStatus } from "../../lib/admin-ops-api";
import { formatDateTime, timeAgo } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { Notice, Spinner } from "../ui";
import "../../styles/admin.css";

function Kpi({ label, value, hint, alert = false }: { label: string; value: string | number; hint?: string; alert?: boolean }) {
  return (
    <div className="card kpi" style={alert ? { borderColor: "var(--accent)" } : undefined}>
      <span className="muted small">{label}</span>
      <strong style={alert ? { color: "var(--accent)" } : undefined}>{value}</strong>
      {hint ? <span className="kpi-hint">{hint}</span> : null}
    </div>
  );
}

function waiting(seconds: number | null): string {
  if (seconds === null) return "nothing waiting";
  if (seconds < 90) return `${seconds} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  return `${Math.round(seconds / 3600)} h`;
}

export default function OpsPanel() {
  const summary = useAsync(() => adminOpsApi.summary(), []);
  const dead = useAsync(() => adminOpsApi.deadEmails(), []);
  const [filter, setFilter] = useState<ErrorStatus | "">("open");
  const errors = useAsync(() => adminOpsApi.errors(filter || undefined), [filter]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(key: string, action: () => Promise<unknown>, success: string) {
    setBusy(key);
    setError(null);
    setMessage(null);
    try {
      await action();
      setMessage(success);
      summary.reload();
      dead.reload();
      errors.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  const s = summary.data;

  return (
    <div className="stack">
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      {summary.loading && !s ? <Spinner label="Checking..." /> : null}
      {summary.error ? <Notice kind="error">{summary.error}</Notice> : null}
      {s ? (
        <>
          <h2 className="section-title" style={{ margin: 0 }}>Email queue</h2>
          <div className="kpi-grid">
            <Kpi label="Waiting" value={s.outbox.queued} hint={`oldest: ${waiting(s.outbox.oldestQueuedSeconds)}`} alert={(s.outbox.oldestQueuedSeconds ?? 0) > 600} />
            <Kpi label="Being retried" value={s.outbox.retrying} alert={s.outbox.retrying > 0} />
            <Kpi label="Gave up (dead)" value={s.outbox.dead} alert={s.outbox.dead > 0} />
            <Kpi label="Sent, last 24 hours" value={s.outbox.sentLast24h} />
          </div>
          <div className="row">
            <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => void act("process", async () => {
              const r = await adminOpsApi.processNow();
              setMessage(`Processed ${r.claimed}: ${r.sent} sent, ${r.retried} will be retried, ${r.dead} gave up.`);
            }, "Done.")}>
              {busy === "process" ? "Sending..." : "Process now"}
            </button>
          </div>

          <div className="card stack">
            <strong>Emails that gave up</strong>
            {dead.loading && !dead.data ? <Spinner label="Loading..." /> : null}
            {dead.data && dead.data.items.length === 0 ? <span className="muted">None. Good.</span> : null}
            {dead.data?.items.map((e) => (
              <div className="settings-row" key={e.id}>
                <div>
                  <strong>{e.subject}</strong> <span className="badge badge-neutral">{e.kind}</span>
                  <div className="muted small">
                    to {e.to} · {e.attempts} tries · {timeAgo(e.createdAt)}
                  </div>
                  {e.lastError ? <div className="small" style={{ color: "var(--danger-text)" }}>{e.lastError}</div> : null}
                </div>
                <div className="row">
                  <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => void act(`retry-${e.id}`, () => adminOpsApi.retry(e.id), "Queued again.")}>
                    Retry
                  </button>
                  <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => void act(`cancel-${e.id}`, () => adminOpsApi.cancel(e.id), "Cancelled.")}>
                    Cancel
                  </button>
                </div>
              </div>
            ))}
          </div>

          <h2 className="section-title" style={{ margin: 0 }}>Server errors</h2>
          <div className="kpi-grid">
            <Kpi label="Open errors" value={s.errors.open} alert={s.errors.open > 0} />
            <Kpi label="Occurrences, last 24 hours" value={s.errors.last24h} />
          </div>
        </>
      ) : null}

      <div className="filters">
        <div className="field">
          <label htmlFor="err-filter">Show</label>
          <select id="err-filter" value={filter} onChange={(e) => setFilter(e.target.value as ErrorStatus | "")}>
            <option value="open">Open</option>
            <option value="resolved">Resolved</option>
            <option value="ignored">Ignored</option>
            <option value="">All</option>
          </select>
        </div>
      </div>
      {errors.loading && !errors.data ? <Spinner label="Loading errors..." /> : null}
      {errors.data && errors.data.items.length === 0 ? <Notice kind="info">No errors here.</Notice> : null}
      {errors.data?.items.map((e) => (
        <div className="card stack" key={e.id}>
          <div className="spread">
            <div>
              <strong>{e.name}</strong> <span className={`badge ${e.status === "open" ? "badge-danger" : "badge-neutral"}`}>{e.status}</span>{" "}
              <span className="badge badge-neutral">×{e.occurrences}</span>
              <div className="small">{e.message}</div>
            </div>
            <div className="row">
              {e.status !== "resolved" ? (
                <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => void act(`r-${e.id}`, () => adminOpsApi.setErrorStatus(e.id, "resolved"), "Marked resolved.")}>
                  Resolve
                </button>
              ) : null}
              {e.status !== "ignored" ? (
                <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => void act(`i-${e.id}`, () => adminOpsApi.setErrorStatus(e.id, "ignored"), "Ignored.")}>
                  Ignore
                </button>
              ) : null}
              {e.status !== "open" ? (
                <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => void act(`o-${e.id}`, () => adminOpsApi.setErrorStatus(e.id, "open"), "Reopened.")}>
                  Reopen
                </button>
              ) : null}
            </div>
          </div>
          <div className="muted small">
            {e.route ?? "outside a request"} {e.location ? `· ${e.location}` : ""} · first {formatDateTime(e.firstSeen)} · last {timeAgo(e.lastSeen)}
            {e.requestId ? ` · request id ${e.requestId} (search the server log for it)` : ""}
          </div>
        </div>
      ))}
    </div>
  );
}

// File: web/src/components/admin/OpsPanel.tsx
// End of file