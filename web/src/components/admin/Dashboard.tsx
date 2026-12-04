/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/Dashboard.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin dashboard: the key numbers of E Marks the Spot at a glance.
 *
 * DETAILED EXPLANATION:
 *   - NUMBER CARDS: members (total, active, new today and this week, active this week, suspended and banned), marks (total, public, new today, moderated), engagement (likes, comments,
 *     reshares, follows), treasure hunts (total, live, checkpoints found today) and SAFETY (open reports, "I am lost" alerts active now and in the last 24 hours).
 *   - CHARTS: sign-ups per day and new marks per day for the last 14 days, and how marks split by category.
 *   - Safety numbers are highlighted when something needs attention (open reports, active alerts).
 *   The numbers are read from the server in one call (adminApi.stats) and can be refreshed with the button.
 *
 * CONNECTS TO: lib/endpoints.ts (adminApi.stats), components/ui.tsx, styles/admin.css.
 */
import { adminApi } from "../../lib/endpoints";
import { CATEGORY_LABEL, categoryEmoji } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { Notice, Spinner } from "../ui";
import "../../styles/admin.css";

function Kpi({ label, value, hint, alert = false }: { label: string; value: number | string; hint?: string; alert?: boolean }) {
  return (
    <div className="card kpi" style={alert ? { borderColor: "var(--accent)" } : undefined}>
      <span className="muted small">{label}</span>
      <strong style={alert ? { color: "var(--accent)" } : undefined}>{value}</strong>
      {hint ? <span className="kpi-hint">{hint}</span> : null}
    </div>
  );
}

function BarChart({ title, data }: { title: string; data: Array<{ day: string; n: number }> }) {
  const max = Math.max(1, ...data.map((d) => d.n));
  const total = data.reduce((sum, d) => sum + d.n, 0);
  return (
    <div className="card stack">
      <div className="spread">
        <strong>{title}</strong>
        <span className="muted small">{total} in 14 days</span>
      </div>
      <div className="bar-chart" role="img" aria-label={`${title}: ${total} in 14 days`}>
        {data.map((d) => (
          <div className="bar-col" key={d.day} title={`${d.day}: ${d.n}`}>
            <div className="bar" style={{ height: `${(d.n / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="spread small muted">
        <span>{data[0]?.day}</span>
        <span>{data[data.length - 1]?.day}</span>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const stats = useAsync(() => adminApi.stats(), []);

  if (stats.loading && !stats.data) return <Spinner label="Counting..." />;
  if (stats.error || !stats.data) return <Notice kind="error">{stats.error ?? "The numbers could not be loaded."}</Notice>;
  const s = stats.data;
  const maxCategory = Math.max(1, ...s.charts.marksByCategory.map((c) => c.n));

  return (
    <div className="stack">
      <div className="row">
        <button type="button" className="btn btn-secondary" onClick={stats.reload}>
          Refresh numbers
        </button>
      </div>

      <h2 className="section-title" style={{ margin: 0 }}>Safety</h2>
      <div className="kpi-grid">
        <Kpi label="Open reports" value={s.safety.openReports} alert={s.safety.openReports > 0} hint="waiting for a moderator" />
        <Kpi label="Help alerts active now" value={s.safety.activeHelpAlerts} alert={s.safety.activeHelpAlerts > 0} hint="last 6 hours" />
        <Kpi label="Help alerts in 24 hours" value={s.safety.helpAlerts24h} />
      </div>

      <h2 className="section-title" style={{ margin: 0 }}>Members</h2>
      <div className="kpi-grid">
        <Kpi label="Total members" value={s.users.total} />
        <Kpi label="Active accounts" value={s.users.active} />
        <Kpi label="New today" value={s.users.new24h} />
        <Kpi label="New this week" value={s.users.new7d} />
        <Kpi label="Signed in this week" value={s.users.active7d} />
        <Kpi label="Suspended" value={s.users.suspended} />
        <Kpi label="Banned" value={s.users.banned} />
        <Kpi label="Deleted (30-day wait)" value={s.users.deleted} />
      </div>

      <h2 className="section-title" style={{ margin: 0 }}>Content and activity</h2>
      <div className="kpi-grid">
        <Kpi label="Marks" value={s.marks.total} hint={`${s.marks.public} public`} />
        <Kpi label="New marks today" value={s.marks.new24h} />
        <Kpi label="Moderated marks" value={s.marks.moderated} />
        <Kpi label="Likes" value={s.engagement.likes} />
        <Kpi label="Comments" value={s.engagement.comments} />
        <Kpi label="Reshares" value={s.engagement.reshares} />
        <Kpi label="Follows" value={s.engagement.follows} />
        <Kpi label="Hunts" value={s.hunts.total} hint={`${s.hunts.active} live`} />
        <Kpi label="Checkpoints found today" value={s.hunts.finds24h} />
      </div>

      <div className="cards-grid">
        <BarChart title="Sign-ups per day" data={s.charts.signupsPerDay} />
        <BarChart title="New marks per day" data={s.charts.marksPerDay} />
      </div>

      <div className="card stack">
        <strong>Marks by category</strong>
        {s.charts.marksByCategory.length === 0 ? <span className="muted">No marks yet.</span> : null}
        {s.charts.marksByCategory.map((c) => (
          <div key={c.category} className="row" style={{ flexWrap: "nowrap" }}>
            <span style={{ width: 120 }}>
              {categoryEmoji(c.category)} {CATEGORY_LABEL[c.category] ?? c.category}
            </span>
            <div className="progress" style={{ flex: 1 }}>
              <span style={{ width: `${(c.n / maxCategory) * 100}%` }} />
            </div>
            <strong style={{ width: 50, textAlign: "right" }}>{c.n}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

// File: web/src/components/admin/Dashboard.tsx
// End of file