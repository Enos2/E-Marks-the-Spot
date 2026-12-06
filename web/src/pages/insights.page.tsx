/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/insights.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Insights page (/insights): how the member's own marks are doing, in plain numbers and simple charts, with tips.
 *
 * DETAILED EXPLANATION:
 *   - PERIOD: the last 7, 14 or 30 days.
 *   - NUMBER CARDS: shown in feeds, opened from feeds, likes, comments, reshares, saves and new followers, each with the change compared with the previous period (an arrow and a percentage).
 *     Shown / opened come from the anonymous feed counters, which are kept for 14 days only; for longer periods the comparison for those two is not available (the page says so).
 *     Likes, comments, reshares and saves are by OTHER people only.
 *   - CHART: pick a number card's metric to see it day by day as bars.
 *   - TOP MARKS: the five that earned the most reaction. "Details" opens one mark's numbers and friendly tips (add a photo, write a story, add tags ...).
 *   - WHEN PEOPLE REACT: the busiest hours of the day (Nairobi time) over the last 30 days, to help choose a good time to share.
 *   - BEST CATEGORIES: which kinds of marks get the most reaction.
 *   PRIVACY: only totals are shown, never who viewed, liked or saved. Only the member can see their own page. The page appears in the menu as "Insights".
 *
 * CONNECTS TO: lib/insights-api.ts, lib/format.ts, components/ui.tsx, styles/admin.css (the KPI cards and bar charts are shared).
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState, Modal, Notice, PageHeader, Spinner } from "../components/ui";
import { insightsApi, type InsightDay, type InsightMetric, type InsightTotals } from "../lib/insights-api";
import { CATEGORY_LABEL, categoryEmoji } from "../lib/format";
import { useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/admin.css";

export const route: PageRoute = { path: "/insights", access: "auth", title: "Insights", nav: { label: "Insights", order: 55 } };

type Days = 7 | 14 | 30;

const LABELS: Record<InsightMetric, string> = {
  views: "Shown in feeds",
  opens: "Opened from feeds",
  likes: "Likes",
  comments: "Comments",
  reshares: "Reshares",
  saves: "Saves",
  newFollowers: "New followers",
};
const ORDER: InsightMetric[] = ["views", "opens", "likes", "comments", "reshares", "saves", "newFollowers"];

function change(current: number, previous: number | null | undefined): string | null {
  if (previous === null || previous === undefined) return null;
  if (previous === 0) return current > 0 ? "new" : null;
  const percent = Math.round(((current - previous) / previous) * 100);
  if (percent === 0) return "no change";
  return `${percent > 0 ? "▲" : "▼"} ${Math.abs(percent)}%`;
}

function Kpi({ label, value, hint, active, onClick }: { label: string; value: number; hint: string | null; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="card kpi"
      onClick={onClick}
      aria-pressed={active}
      style={{ textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit", borderColor: active ? "var(--brand)" : undefined }}
    >
      <span className="muted small">{label}</span>
      <strong>{value}</strong>
      {hint ? <span className="kpi-hint">{hint} vs the period before</span> : <span className="kpi-hint">&nbsp;</span>}
    </button>
  );
}

function Bars({ series, metric }: { series: InsightDay[]; metric: InsightMetric }) {
  const max = Math.max(1, ...series.map((d) => d[metric]));
  return (
    <div>
      <div className="bar-chart" role="img" aria-label={`${LABELS[metric]} per day`}>
        {series.map((d) => (
          <div className="bar-col" key={d.day} title={`${d.day}: ${d[metric]}`}>
            <div className="bar" style={{ height: `${(d[metric] / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="spread small muted" style={{ marginTop: 6 }}>
        <span>{series[0]?.day}</span>
        <span>{series[series.length - 1]?.day}</span>
      </div>
    </div>
  );
}

function MarkDetails({ markId, days, onClose }: { markId: string; days: Days; onClose: () => void }) {
  const detail = useAsync(() => insightsApi.mark(markId, days), [markId, days]);
  const [metric, setMetric] = useState<InsightMetric>("likes");
  const d = detail.data;
  return (
    <Modal open title={d ? d.mark.title.slice(0, 60) : "Mark insights"} onClose={onClose} wide>
      {detail.loading && !d ? <Spinner label="Loading..." /> : null}
      {detail.error ? <Notice kind="error">{detail.error}</Notice> : null}
      {d ? (
        <div className="stack">
          <div className="kpi-grid">
            {(["views", "opens", "likes", "comments", "reshares", "saves"] as InsightMetric[]).map((key) => (
              <button
                type="button"
                key={key}
                className="card kpi"
                onClick={() => setMetric(key)}
                aria-pressed={metric === key}
                style={{ textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit", borderColor: metric === key ? "var(--brand)" : undefined }}
              >
                <span className="muted small">{LABELS[key]}</span>
                <strong>{d.totals[key]}</strong>
              </button>
            ))}
          </div>
          <div className="card stack">
            <strong>{LABELS[metric]} per day (last {days} days)</strong>
            <Bars series={d.series} metric={metric} />
          </div>
          <div className="card stack">
            <strong>Tips</strong>
            {d.tips.length === 0 ? <span className="muted">Nothing to improve right now. Nice work.</span> : null}
            <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
              {d.tips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </div>
          <Link to={`/marks/${d.mark.id}`} className="btn btn-secondary" style={{ justifySelf: "start" }}>
            Open the mark
          </Link>
        </div>
      ) : null}
    </Modal>
  );
}

export default function InsightsPage() {
  const [days, setDays] = useState<Days>(14);
  const [metric, setMetric] = useState<InsightMetric>("likes");
  const [selected, setSelected] = useState<string | null>(null);
  const overview = useAsync(() => insightsApi.overview(days), [days]);
  const data = overview.data;

  const peak = data ? data.hourly.reduce((best, n, hour) => (n > (data.hourly[best] ?? 0) ? hour : best), 0) : 0;
  const maxHour = data ? Math.max(1, ...data.hourly) : 1;
  const hasActivity = data ? ORDER.some((key) => data.totals[key] > 0) : false;

  return (
    <>
      <PageHeader
        title="Insights"
        subtitle="How your marks are doing. Only you can see this, and it shows numbers, never names."
        actions={
          <div className="field">
            <label htmlFor="insights-days">Period</label>
            <select id="insights-days" value={days} onChange={(e) => setDays(Number(e.target.value) as Days)}>
              <option value={7}>Last 7 days</option>
              <option value={14}>Last 14 days</option>
              <option value={30}>Last 30 days</option>
            </select>
          </div>
        }
      />

      {overview.loading && !data ? <Spinner label="Counting..." /> : null}
      {overview.error ? <Notice kind="error">{overview.error}</Notice> : null}

      {data ? (
        <div className="stack">
          {!hasActivity ? (
            <EmptyState icon="📊" title="Nothing to show yet">
              Share a public mark and, as people see and react to it, the numbers will appear here.
            </EmptyState>
          ) : null}

          <div className="kpi-grid">
            {ORDER.map((key) => (
              <Kpi key={key} label={LABELS[key]} value={data.totals[key]} hint={change(data.totals[key], data.previous[key])} active={metric === key} onClick={() => setMetric(key)} />
            ))}
          </div>
          {(data.previous.views === null || data.previous.opens === null) && days > 7 ? (
            <p className="muted small" style={{ margin: 0 }}>
              "Shown" and "opened" are kept for {data.feedCounterDays} days only, so they cannot be compared with the period before for this length. Choose 7 days to compare them.
            </p>
          ) : null}

          <div className="card stack">
            <strong>
              {LABELS[metric]} per day
            </strong>
            <Bars series={data.series} metric={metric} />
          </div>

          <div className="card stack">
            <strong>Your top marks</strong>
            {data.topMarks.length === 0 ? <span className="muted">No reactions in this period yet.</span> : null}
            {data.topMarks.map((m) => (
              <div className="settings-row" key={m.id}>
                <div style={{ minWidth: 0 }}>
                  <Link to={`/marks/${m.id}`}>
                    <strong>
                      {categoryEmoji(m.category)} {m.title}
                    </strong>
                  </Link>
                  <div className="muted small">
                    {m.totals.views} shown · {m.totals.opens} opened · {m.totals.likes} likes · {m.totals.comments} comments · {m.totals.reshares} reshares · {m.totals.saves} saves
                  </div>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => setSelected(m.id)}>
                  Details and tips
                </button>
              </div>
            ))}
          </div>

          <div className="cards-grid">
            <div className="card stack">
              <strong>When people react</strong>
              <span className="muted small">
                Busiest around {String(peak).padStart(2, "0")}:00 ({data.timezone.replace("_", " ")}), last 30 days.
              </span>
              <div className="bar-chart" role="img" aria-label="Reactions by hour of the day">
                {data.hourly.map((n, hour) => (
                  <div className="bar-col" key={hour} title={`${String(hour).padStart(2, "0")}:00: ${n}`}>
                    <div className="bar" style={{ height: `${(n / maxHour) * 100}%` }} />
                  </div>
                ))}
              </div>
              <div className="spread small muted">
                <span>00:00</span>
                <span>12:00</span>
                <span>23:00</span>
              </div>
            </div>

            <div className="card stack">
              <strong>Best categories</strong>
              {data.categories.length === 0 ? <span className="muted">No data yet.</span> : null}
              {data.categories.map((c) => (
                <div className="row" style={{ flexWrap: "nowrap" }} key={c.category}>
                  <span style={{ width: 130 }}>
                    {categoryEmoji(c.category)} {CATEGORY_LABEL[c.category] ?? c.category}
                  </span>
                  <div className="progress" style={{ flex: 1 }}>
                    <span style={{ width: `${(c.points / Math.max(1, data.categories[0]?.points ?? 1)) * 100}%` }} />
                  </div>
                  <span className="muted small" style={{ width: 70, textAlign: "right" }}>
                    {c.marks} mark{c.marks === 1 ? "" : "s"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {selected ? <MarkDetails markId={selected} days={days} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

// File: web/src/pages/insights.page.tsx
// End of file