/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/JobsPanel.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin "Background jobs" panel (inside Admin -> Settings): shows each scheduled job and lets an admin run one now.
 *
 * DETAILED EXPLANATION:
 *   - For each job: its name and what it does, when it runs (in words, with Nairobi time), whether it is running right now, its LAST run (ok or failed, who started it, how long ago, what it
 *     did, or the error), the last success and when it will run next.
 *   - "Run now" starts the job at once. If it is already running somewhere, the panel says so and nothing starts twice. The click is recorded in the audit log.
 *   - "History" shows the last 20 runs of the job.
 *   - Needs the system.manage permission (the panel is shown only to roles that have it; the server checks again).
 *
 * CONNECTS TO: lib/admin-jobs-api.ts, lib/format.ts, components/ui.tsx.
 */
import { useState } from "react";
import { describeError } from "../../lib/api";
import { adminJobsApi, type JobRun } from "../../lib/admin-jobs-api";
import { formatDateTime, timeAgo } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { Notice, Spinner } from "../ui";

function statusBadge(status: string) {
  if (status === "ok") return <span className="badge">ok</span>;
  if (status === "running") return <span className="badge badge-warn">running</span>;
  return <span className="badge badge-danger">{status}</span>;
}

function RunLine({ run }: { run: JobRun }) {
  return (
    <div className="small" style={{ padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
      {statusBadge(run.status)} {formatDateTime(run.startedAt)} · {run.triggeredBy === "manual" ? "started by an admin" : "scheduled"}
      {run.error ? <div style={{ color: "var(--danger-text)" }}>{run.error}</div> : null}
      {Object.keys(run.details).length > 0 ? <pre className="json-box">{JSON.stringify(run.details, null, 1)}</pre> : null}
    </div>
  );
}

export default function JobsPanel() {
  const jobs = useAsync(() => adminJobsApi.list(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<{ name: string; runs: JobRun[] } | null>(null);

  async function run(name: string) {
    setBusy(name);
    setMessage(null);
    setError(null);
    try {
      const outcome = await adminJobsApi.run(name);
      if (outcome.status === "ok") setMessage(`"${name}" finished.`);
      else if (outcome.status === "skipped") setMessage(outcome.message ?? "It is already running.");
      else setError(`"${name}" failed: ${outcome.error ?? "unknown error"}`);
      jobs.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function showHistory(name: string) {
    if (history?.name === name) {
      setHistory(null);
      return;
    }
    try {
      setHistory({ name, runs: (await adminJobsApi.runs(name)).items });
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <div className="card settings-card">
      <h2>Background jobs</h2>
      <p className="muted" style={{ margin: 0 }}>
        Scheduled work that keeps the app tidy and sends the weekly summary. Only one copy of a job runs at a time, even with several servers.
      </p>
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {jobs.loading && !jobs.data ? <Spinner label="Loading jobs..." /> : null}
      {jobs.error ? <Notice kind="error">{jobs.error}</Notice> : null}

      {jobs.data?.items.map((job) => (
        <div className="stack" key={job.name} style={{ paddingTop: 12, borderTop: "1px solid var(--border)" }}>
          <div className="spread">
            <div>
              <strong>{job.title}</strong> <span className="muted small">({job.name})</span>
              <div className="muted small">{job.description}</div>
              <div className="muted small">Runs {job.schedule}. Next: {formatDateTime(job.nextRunAt)}.</div>
            </div>
            <div className="row">
              {job.running ? <span className="badge badge-warn">running now</span> : null}
              <button type="button" className="btn btn-secondary" disabled={busy !== null || job.running} onClick={() => void run(job.name)}>
                {busy === job.name ? "Running..." : "Run now"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void showHistory(job.name)}>
                {history?.name === job.name ? "Hide history" : "History"}
              </button>
            </div>
          </div>
          {job.lastRun ? (
            <div className="small">
              Last run: {statusBadge(job.lastRun.status)} {timeAgo(job.lastRun.startedAt)} ({job.lastRun.triggeredBy === "manual" ? "started by an admin" : "scheduled"})
              {job.lastRun.error ? <div style={{ color: "var(--danger-text)" }}>{job.lastRun.error}</div> : null}
              {Object.keys(job.lastRun.details).length > 0 ? <pre className="json-box">{JSON.stringify(job.lastRun.details, null, 1)}</pre> : null}
            </div>
          ) : (
            <div className="muted small">Never run yet.</div>
          )}
          {history?.name === job.name ? (
            <div>
              {history.runs.length === 0 ? <span className="muted small">No runs recorded.</span> : null}
              {history.runs.map((r, index) => (
                <RunLine key={`${r.startedAt}-${index}`} run={r} />
              ))}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

// File: web/src/components/admin/JobsPanel.tsx
// End of file