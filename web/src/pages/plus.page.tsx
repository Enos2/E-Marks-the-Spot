/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/plus.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Plus page (/plus): what Plus gives, how to buy it with M-Pesa, the member's status and receipts, and the Plus-only extended insights.
 *
 * DETAILED EXPLANATION:
 *   - STATUS: whether Plus is active and until when. Plus is a ONE-OFF payment: nothing renews by itself.
 *   - PERKS: the list comes from the server and contains only features that really work. A reminder says that safety and privacy features are always free.
 *   - BUYING: choose a plan, type the Safaricom number, press pay. An M-Pesa PIN prompt appears on the phone. The page then checks the payment every 3 seconds (up to 2 minutes) and shows
 *     "Paid", "Cancelled", "Not paid" or "Timed out". If the member pays but the page was closed, the receipt and status still appear here later. The phone number is sent once and never stored.
 *   - SIMULATED MODE (development only): a yellow box offers Approve and Cancel buttons that play the customer, so the whole flow can be tried without any real money.
 *   - RECEIPTS: the last payments with amount, status and the M-Pesa receipt number.
 *   - EXTENDED INSIGHTS (Plus only): 60 or 90 days of the member's own numbers (counts only, never names) with a day-by-day chart and "Download CSV". Without Plus the section explains the offer.
 *
 * CONNECTS TO: lib/payments-api.ts, lib/insights-api.ts (types), lib/format.ts, components/ui.tsx, styles/admin.css (bar charts and number cards).
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { EmptyState, Notice, PageHeader, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { formatDate, formatDateTime } from "../lib/format";
import { useAsync } from "../lib/hooks";
import type { InsightDay, InsightMetric } from "../lib/insights-api";
import type { PageRoute } from "../lib/page-registry";
import { paymentsApi, type PaymentView, type PlanCode } from "../lib/payments-api";
import "../styles/admin.css";
import "../styles/pages.css";

export const route: PageRoute = { path: "/plus", access: "auth", title: "Plus", nav: { label: "Plus", order: 70 } };

const STATUS_TEXT: Record<string, string> = {
  pending: "Waiting for your M-Pesa PIN",
  succeeded: "Paid",
  failed: "Not paid",
  cancelled: "Cancelled",
  expired: "Timed out",
};

function statusBadge(status: string) {
  if (status === "succeeded") return <span className="badge">Paid</span>;
  if (status === "pending") return <span className="badge badge-warn">Waiting</span>;
  return <span className="badge badge-neutral">{STATUS_TEXT[status] ?? status}</span>;
}

const METRICS: Array<{ key: InsightMetric; label: string }> = [
  { key: "views", label: "Shown in feeds" },
  { key: "opens", label: "Opened from feeds" },
  { key: "likes", label: "Likes" },
  { key: "comments", label: "Comments" },
  { key: "reshares", label: "Reshares" },
  { key: "saves", label: "Saves" },
  { key: "newFollowers", label: "New followers" },
];

function toCsv(series: InsightDay[]): string {
  const header = "day,shown_in_feeds,opened_from_feeds,likes,comments,reshares,saves,new_followers";
  return [header, ...series.map((d) => [d.day, d.views, d.opens, d.likes, d.comments, d.reshares, d.saves, d.newFollowers].join(","))].join("\n");
}

function ExtendedInsights() {
  const [days, setDays] = useState<60 | 90>(90);
  const [metric, setMetric] = useState<InsightMetric>("likes");
  const insights = useAsync(() => paymentsApi.plusInsights(days), [days]);
  const data = insights.data;
  const max = data ? Math.max(1, ...data.series.map((d) => d[metric])) : 1;

  function download() {
    if (!data) return;
    const blob = new Blob([toCsv(data.series)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `emarksthespot-insights-${days}-days.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="card settings-card">
      <div className="spread">
        <h2>Extended insights</h2>
        <div className="row">
          <div className="field">
            <label htmlFor="plus-days">Period</label>
            <select id="plus-days" value={days} onChange={(e) => setDays(Number(e.target.value) as 60 | 90)}>
              <option value={60}>Last 60 days</option>
              <option value={90}>Last 90 days</option>
            </select>
          </div>
          <button type="button" className="btn btn-secondary" onClick={download} disabled={!data}>
            Download CSV
          </button>
        </div>
      </div>
      {insights.loading && !data ? <Spinner label="Counting..." /> : null}
      {insights.error ? <Notice kind="error">{insights.error}</Notice> : null}
      {data ? (
        <>
          <div className="kpi-grid">
            {METRICS.map((m) => (
              <button
                type="button"
                key={m.key}
                className="card kpi"
                aria-pressed={metric === m.key}
                onClick={() => setMetric(m.key)}
                style={{ textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit", borderColor: metric === m.key ? "var(--brand)" : undefined }}
              >
                <span className="muted small">{m.label}</span>
                <strong>{data.totals[m.key]}</strong>
              </button>
            ))}
          </div>
          <div>
            <div className="bar-chart" role="img" aria-label={`${metric} per day`}>
              {data.series.map((d) => (
                <div className="bar-col" key={d.day} title={`${d.day}: ${d[metric]}`}>
                  <div className="bar" style={{ height: `${(d[metric] / max) * 100}%` }} />
                </div>
              ))}
            </div>
            <div className="spread small muted" style={{ marginTop: 6 }}>
              <span>{data.series[0]?.day}</span>
              <span>{data.series[data.series.length - 1]?.day}</span>
            </div>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Counts about your own marks only, never who. For the shorter periods and per-mark tips, see <Link to="/insights">Insights</Link>.
          </p>
        </>
      ) : null}
    </div>
  );
}

export default function PlusPage() {
  const plans = useAsync(() => paymentsApi.plans(), []);
  const me = useAsync(() => paymentsApi.me(), []);
  const [selected, setSelected] = useState<PlanCode | null>(null);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [watching, setWatching] = useState<{ id: string; startedAt: number } | null>(null);
  const [live, setLive] = useState<PaymentView | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!watching) return;
    let cancelled = false;
    async function poll() {
      if (!watching || cancelled) return;
      try {
        const result = await paymentsApi.get(watching.id);
        if (cancelled) return;
        setLive(result.payment);
        if (result.payment.status !== "pending") {
          setWatching(null);
          me.reload();
          return;
        }
      } catch {
        // keep trying until the time is up
      }
      if (Date.now() - watching.startedAt > 120_000) {
        setWatching(null);
        setTimedOut(true);
        return;
      }
      timer.current = window.setTimeout(() => void poll(), 3000);
    }
    timer.current = window.setTimeout(() => void poll(), 2000);
    return () => {
      cancelled = true;
      if (timer.current) window.clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching?.id]);

  async function pay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError(null);
    setTimedOut(false);
    setLive(null);
    try {
      const started = await paymentsApi.checkout(selected, phone.trim());
      setWatching({ id: started.id, startedAt: Date.now() });
      setPhone("");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function simulate(outcome: "success" | "cancel") {
    if (!watching) return;
    try {
      const result = await paymentsApi.simulate(watching.id, outcome);
      if (result.payment) {
        setLive(result.payment);
        setWatching(null);
        me.reload();
      }
    } catch (err) {
      setError(describeError(err));
    }
  }

  const info = plans.data;
  const status = me.data?.plus;

  return (
    <>
      <PageHeader title="E Marks the Spot Plus" subtitle="Support the app and get extra insights. A one-off payment: nothing renews by itself." />

      {plans.loading && !info ? <Spinner label="Loading..." /> : null}
      {plans.error ? <Notice kind="error">{plans.error}</Notice> : null}

      {status ? (
        <div className="card settings-card">
          <h2>Your Plus</h2>
          {status.active ? (
            <Notice kind="ok">
              Plus is active until <strong>{status.until ? formatDate(status.until) : ""}</strong>
              {status.grantedByAdmin ? " (including a gift from the team)" : ""}. You can extend it any time: the new time is added to what you have left.
            </Notice>
          ) : (
            <p className="muted" style={{ margin: 0 }}>You do not have Plus right now.</p>
          )}
        </div>
      ) : null}

      {info ? (
        <div className="card settings-card">
          <h2>What Plus gives you</h2>
          <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
            {info.perks.map((perk) => (
              <li key={perk}>{perk}</li>
            ))}
          </ul>
          <p className="muted small" style={{ margin: 0 }}>
            Safety and privacy are never for sale: the help button, hidden locations, blocking, reporting and downloading your data are free for everyone, always.
          </p>
        </div>
      ) : null}

      {info && !info.enabled ? <EmptyState icon="🚧" title="Plus is not available yet">Payments are being set up. Please check again soon.</EmptyState> : null}

      {info && info.enabled ? (
        <div className="card settings-card">
          <h2>Get Plus</h2>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div className="cards-grid">
            {info.plans.map((plan) => (
              <button
                type="button"
                key={plan.code}
                className="card"
                aria-pressed={selected === plan.code}
                onClick={() => setSelected(plan.code)}
                disabled={watching !== null}
                style={{ textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit", borderColor: selected === plan.code ? "var(--brand)" : undefined }}
              >
                <strong>{plan.title}</strong>
                <div style={{ fontSize: "1.6rem", fontWeight: 800 }}>KES {plan.priceKes}</div>
                <span className="muted small">{plan.months === 12 ? "One payment for a whole year" : "One payment for a month"}</span>
              </button>
            ))}
          </div>

          {selected && !watching ? (
            <form className="stack" onSubmit={pay}>
              <div className="field">
                <label htmlFor="plus-phone">Your Safaricom number (the M-Pesa prompt goes here)</label>
                <input id="plus-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} required />
                <span className="hint">We use the number once to send the prompt and do not keep it. We keep only the last 4 digits for your receipt.</span>
              </div>
              <button type="submit" className="btn btn-primary btn-lg" disabled={busy || phone.trim().length < 9} style={{ justifySelf: "start" }}>
                {busy ? "Sending the prompt..." : `Pay KES ${info.plans.find((p) => p.code === selected)?.priceKes} with M-Pesa`}
              </button>
            </form>
          ) : null}

          {watching ? (
            <div className="stack">
              <Notice kind="info">
                <strong>Check your phone.</strong> An M-Pesa prompt is waiting: enter your PIN to finish. This page updates by itself.
              </Notice>
              <Spinner label="Waiting for M-Pesa..." />
              {info.mode === "simulated" ? (
                <div className="card stack" style={{ borderColor: "var(--warn-text)" }}>
                  <strong>Simulated mode (development only)</strong>
                  <span className="muted small">No real money moves. Play the customer:</span>
                  <div className="row">
                    <button type="button" className="btn btn-primary" onClick={() => void simulate("success")}>
                      Approve payment
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => void simulate("cancel")}>
                      Cancel payment
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {live && live.status === "succeeded" ? <Notice kind="ok">🎉 Paid. Thank you! Your Plus is active.{live.receipt ? ` M-Pesa receipt: ${live.receipt}.` : ""}</Notice> : null}
          {live && (live.status === "cancelled" || live.status === "failed" || live.status === "expired") ? (
            <Notice kind="warn">The payment was not completed ({STATUS_TEXT[live.status]}). You were not charged. You can try again.</Notice>
          ) : null}
          {timedOut ? <Notice kind="warn">We did not hear back yet. If you entered your PIN, your receipt will appear below within a few minutes. If not, you can try again.</Notice> : null}
        </div>
      ) : null}

      <div className="card settings-card">
        <h2>Your receipts</h2>
        {me.loading && !me.data ? <Spinner label="Loading..." /> : null}
        {me.data && me.data.payments.length === 0 ? <p className="muted" style={{ margin: 0 }}>No payments yet.</p> : null}
        {me.data?.payments.map((p) => (
          <div className="settings-row" key={p.id}>
            <div>
              <strong>KES {p.amountKes}</strong> · {p.planCode === "plus_year" ? "12 months" : "1 month"} {statusBadge(p.status)}
              <div className="muted small">
                {formatDateTime(p.createdAt)}
                {p.receipt ? ` · M-Pesa receipt ${p.receipt}` : ""}
              </div>
            </div>
          </div>
        ))}
      </div>

      {status?.active ? (
        <ExtendedInsights />
      ) : info ? (
        <div className="card settings-card">
          <h2>Extended insights</h2>
          <p className="muted" style={{ margin: 0 }}>See how your marks did over the last 60 or 90 days, and download the numbers as a spreadsheet. Free members see the last 30 days in Insights.</p>
        </div>
      ) : null}
    </>
  );
}

// File: web/src/pages/plus.page.tsx
// End of file