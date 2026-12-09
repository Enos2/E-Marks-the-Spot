/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/PaymentsPanel.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin "Payments" section: the numbers, the list of payments, and the tools to settle a stuck payment or gift Plus.
 *
 * DETAILED EXPLANATION:
 *   - NUMBERS: payments received and shillings in the last 30 days, unpaid attempts, payments waiting now, and members with Plus right now. A notice shows the payment mode and any
 *     problem with the M-Pesa settings (in words, never secrets).
 *   - LIST: the payments newest first (filter by status, 20 per page): member, plan, amount, status, M-Pesa receipt, the LAST 4 digits of the phone (full numbers are never stored), date.
 *     "Reconcile" asks M-Pesa about a pending or expired payment and applies the answer (for a callback that never arrived). It is recorded in the audit log.
 *   - GIFT PLUS: give a member Plus for 1 to 12 months with a written reason (recorded in the audit log). Use it for fixes (a payment that M-Pesa confirms outside the app) and for gifts.
 *   Needs the system.manage permission; the server checks again.
 *
 * CONNECTS TO: lib/payments-api.ts (adminPaymentsApi), lib/format.ts, components/ui.tsx, styles/admin.css.
 */
import { useEffect, useState, type FormEvent } from "react";
import { describeError } from "../../lib/api";
import { formatDateTime } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { adminPaymentsApi, type AdminPaymentRow, type PaymentStatus } from "../../lib/payments-api";
import { LoadMore, Notice, Spinner } from "../ui";
import "../../styles/admin.css";

function Kpi({ label, value, alert = false }: { label: string; value: string | number; alert?: boolean }) {
  return (
    <div className="card kpi" style={alert ? { borderColor: "var(--accent)" } : undefined}>
      <span className="muted small">{label}</span>
      <strong style={alert ? { color: "var(--accent)" } : undefined}>{value}</strong>
    </div>
  );
}

function statusBadge(status: PaymentStatus) {
  if (status === "succeeded") return <span className="badge">paid</span>;
  if (status === "pending") return <span className="badge badge-warn">pending</span>;
  return <span className="badge badge-neutral">{status}</span>;
}

export default function PaymentsPanel() {
  const summary = useAsync(() => adminPaymentsApi.summary(), []);
  const [status, setStatus] = useState<PaymentStatus | "">("");
  const [items, setItems] = useState<AdminPaymentRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [username, setUsername] = useState("");
  const [months, setMonths] = useState(1);
  const [reason, setReason] = useState("");

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await adminPaymentsApi.list({ limit: 20, ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) });
      setItems((previous) => (cursor ? [...previous, ...page.items] : page.items));
      setNext(page.nextCursor);
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  async function reconcile(id: string) {
    setBusy(id);
    setError(null);
    setMessage(null);
    try {
      const result = await adminPaymentsApi.reconcile(id);
      setMessage(`Reconciled: the payment is now "${result.status}".`);
      void load();
      summary.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function grant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (reason.trim().length < 3) return setError("Write a short reason (at least 3 characters). It is saved in the audit log.");
    setBusy("grant");
    try {
      const result = await adminPaymentsApi.grant(username.trim().replace(/^@/, ""), months, reason.trim());
      setMessage(`Plus for @${username.trim().replace(/^@/, "")} now lasts until ${formatDateTime(result.until)}.`);
      setUsername("");
      setReason("");
      summary.reload();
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

      {summary.loading && !s ? <Spinner label="Counting..." /> : null}
      {s ? (
        <>
          {s.mode === "off" ? <Notice kind="info">Payments are OFF. Set PAYMENTS_MODE in the server settings to start (see docs/PAYMENTS.md).</Notice> : null}
          {s.mode === "simulated" ? <Notice kind="warn">Payments are SIMULATED: no real money moves. This is for development only.</Notice> : null}
          {s.problems.map((problem) => (
            <Notice kind="error" key={problem}>
              {problem}
            </Notice>
          ))}
          <div className="kpi-grid">
            <Kpi label="Received, last 30 days" value={`KES ${s.revenueLast30DaysKes}`} />
            <Kpi label="Payments, last 30 days" value={s.paidLast30Days} />
            <Kpi label="Not completed, 30 days" value={s.unpaidLast30Days} />
            <Kpi label="Waiting now" value={s.pendingNow} alert={s.pendingNow > 0} />
            <Kpi label="Plus members now" value={s.activeMembers} />
          </div>
        </>
      ) : null}

      <form className="card stack" onSubmit={grant}>
        <strong>Gift Plus</strong>
        <div className="row">
          <div className="field grow">
            <label htmlFor="grant-user">Username</label>
            <input id="grant-user" type="text" value={username} onChange={(e) => setUsername(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="grant-months">Months</label>
            <select id="grant-months" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
              {[1, 2, 3, 6, 12].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div className="field grow">
            <label htmlFor="grant-reason">Reason (saved in the audit log)</label>
            <input id="grant-reason" type="text" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} required />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy === "grant" || !username.trim()}>
            Give Plus
          </button>
        </div>
      </form>

      <div className="filters">
        <div className="field">
          <label htmlFor="pay-status">Show</label>
          <select id="pay-status" value={status} onChange={(e) => setStatus(e.target.value as PaymentStatus | "")}>
            <option value="">All payments</option>
            <option value="pending">Waiting</option>
            <option value="succeeded">Paid</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
            <option value="expired">Timed out</option>
          </select>
        </div>
      </div>

      {loading && items.length === 0 ? <Spinner label="Loading payments..." /> : null}
      <div className="card table-wrap" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              <th>When</th>
              <th>Member</th>
              <th>Plan</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Receipt</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((p) => (
              <tr key={p.id}>
                <td className="small">{formatDateTime(p.createdAt)}</td>
                <td>
                  @{p.username}
                  {p.phoneLast4 ? <div className="muted small">phone …{p.phoneLast4}</div> : null}
                </td>
                <td>{p.planCode === "plus_year" ? "12 months" : "1 month"}</td>
                <td>KES {p.amountKes}</td>
                <td>
                  {statusBadge(p.status)}
                  {p.resultDesc && p.status !== "succeeded" ? <div className="muted small">{p.resultDesc}</div> : null}
                </td>
                <td className="small">{p.receipt ?? "-"}</td>
                <td>
                  {p.status === "pending" || p.status === "expired" ? (
                    <button type="button" className="btn btn-secondary" disabled={busy === p.id} onClick={() => void reconcile(p.id)}>
                      {busy === p.id ? "Asking..." : "Reconcile"}
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && items.length === 0 && !error ? <p className="muted" style={{ padding: 16 }}>No payments yet.</p> : null}
      </div>
      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />
    </div>
  );
}

// File: web/src/components/admin/PaymentsPanel.tsx
// End of file