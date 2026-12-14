/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/BusinessPanel.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin "Businesses" section: review new listings, set the listing period, feature, extend, suspend, and approve the "Sponsored by" labels on hunts.
 *
 * DETAILED EXPLANATION:
 *   - LISTINGS: filter by status (waiting for review is the default). Each card shows the details the public will see, the owner's username (moderators only), the listing period, any payment
 *     reference you noted, and how many OPEN reports it has (reported listings come first).
 *   - ACTIONS: Approve (choose the listing period in months, optionally Featured, and note the payment reference if the business paid you outside the app), Reject or Suspend (a reason is required and
 *     the owner sees it), Reinstate (a suspended listing), Extend (a renewal), Feature on or off, and Dismiss reports. Every action is recorded in the audit log and the owner is notified.
 *   - SPONSOR LABELS: requests from business owners to show "Sponsored by ..." on one of their open hunts, with Approve and Reject.
 *   Needs the content.moderate permission; the server checks again.
 *
 * CONNECTS TO: lib/business-api.ts (adminBusinessApi), lib/format.ts, components/ui.tsx, styles/admin.css.
 */
import { useState, type FormEvent } from "react";
import { describeError } from "../../lib/api";
import { BUSINESS_CATEGORY_EMOJI, BUSINESS_CATEGORY_LABEL, adminBusinessApi, type AdminBusiness, type ListingStatus, type ReviewDecision } from "../../lib/business-api";
import { formatDate, formatDateTime } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { Notice, Spinner } from "../ui";
import "../../styles/admin.css";

type ActionKind = "approve" | "reject" | "suspend" | "extend";

function Card({ b, onDone, onError }: { b: AdminBusiness; onDone: (text: string) => void; onError: (text: string) => void }) {
  const [action, setAction] = useState<ActionKind | null>(null);
  const [months, setMonths] = useState(3);
  const [featured, setFeatured] = useState(false);
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(decision: ReviewDecision, success: string) {
    setBusy(true);
    try {
      await adminBusinessApi.review(b.id, decision);
      setAction(null);
      setReason("");
      onDone(success);
    } catch (err) {
      onError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action === "approve") void run({ decision: "approve", months, featured, ...(reference.trim() ? { paymentReference: reference.trim() } : {}) }, `"${b.name}" approved.`);
    else if (action === "extend") void run({ decision: "extend", months, ...(reference.trim() ? { paymentReference: reference.trim() } : {}) }, `"${b.name}" extended.`);
    else if (action === "reject") void run({ decision: "reject", reason: reason.trim() }, `"${b.name}" rejected.`);
    else if (action === "suspend") void run({ decision: "suspend", reason: reason.trim() }, `"${b.name}" suspended.`);
  }

  const needsMonths = action === "approve" || action === "extend";
  const needsReason = action === "reject" || action === "suspend";

  return (
    <div className="card stack">
      <div className="spread">
        <div>
          <strong>
            {BUSINESS_CATEGORY_EMOJI[b.category]} {b.name}
          </strong>{" "}
          <span className={`badge ${b.status === "approved" ? "" : b.status === "pending" ? "badge-warn" : "badge-danger"}`}>{b.status}</span>{" "}
          {b.featured ? <span className="badge">Featured</span> : null}
          {b.openReports > 0 ? <span className="badge badge-danger">{b.openReports} open report{b.openReports === 1 ? "" : "s"}</span> : null}
          <div className="muted small">
            {BUSINESS_CATEGORY_LABEL[b.category]} · owner @{b.ownerUsername} · submitted {formatDateTime(b.createdAt)}
          </div>
        </div>
      </div>
      {b.description ? <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{b.description}</p> : null}
      <div className="muted small">
        {b.addressText ? `${b.addressText} · ` : ""}
        <a href={`https://www.google.com/maps?q=${b.lat},${b.lng}`} target="_blank" rel="noopener noreferrer">map point ({b.lat.toFixed(5)}, {b.lng.toFixed(5)})</a>
        {b.phone ? ` · ${b.phone}` : ""}
        {b.website ? (
          <>
            {" · "}
            <a href={b.website} target="_blank" rel="noopener noreferrer">{b.website}</a>
          </>
        ) : null}
      </div>
      <div className="muted small">
        {b.listedUntil ? `Listed until ${formatDate(b.listedUntil)}` : "No listing period set"}
        {b.paymentReference ? ` · payment reference: ${b.paymentReference}` : ""}
        {b.reviewNote ? ` · note shown to the owner: ${b.reviewNote}` : ""}
      </div>

      <div className="row">
        {b.status !== "approved" && b.status !== "suspended" ? (
          <button type="button" className="btn btn-primary" onClick={() => setAction("approve")}>
            Approve
          </button>
        ) : null}
        {b.status === "approved" ? (
          <button type="button" className="btn btn-secondary" onClick={() => setAction("extend")}>
            Extend
          </button>
        ) : null}
        {b.status === "suspended" ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run({ decision: "reinstate" }, `"${b.name}" reinstated.`)}>
            Reinstate
          </button>
        ) : null}
        {b.status === "pending" ? (
          <button type="button" className="btn btn-secondary" onClick={() => setAction("reject")}>
            Reject
          </button>
        ) : null}
        {b.status === "approved" ? (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run({ decision: "feature", featured: !b.featured }, b.featured ? "Featured label removed." : "Now featured.")}>
            {b.featured ? "Remove Featured" : "Make Featured"}
          </button>
        ) : null}
        {b.status !== "suspended" ? (
          <button type="button" className="btn btn-danger" onClick={() => setAction("suspend")}>
            Suspend
          </button>
        ) : null}
        {b.openReports > 0 ? (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run({ decision: "dismiss_reports" }, "Reports dismissed.")}>
            Dismiss reports
          </button>
        ) : null}
      </div>

      {action ? (
        <form className="row" onSubmit={submit}>
          {needsMonths ? (
            <div className="field">
              <label htmlFor={`m-${b.id}`}>Listing period</label>
              <select id={`m-${b.id}`} value={months} onChange={(e) => setMonths(Number(e.target.value))}>
                {[1, 3, 6, 12, 24].map((m) => (
                  <option key={m} value={m}>
                    {m} month{m === 1 ? "" : "s"}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {needsMonths ? (
            <div className="field grow">
              <label htmlFor={`r-${b.id}`}>Payment reference (optional, for your records)</label>
              <input id={`r-${b.id}`} type="text" maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="M-Pesa receipt, invoice number..." />
            </div>
          ) : null}
          {action === "approve" ? (
            <label className="checkbox-row">
              <input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} />
              <span>Featured (shown first, with a label)</span>
            </label>
          ) : null}
          {needsReason ? (
            <div className="field grow">
              <label htmlFor={`x-${b.id}`}>Reason (the owner will see it)</label>
              <input id={`x-${b.id}`} type="text" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} />
            </div>
          ) : null}
          <button type="submit" className="btn btn-primary" disabled={busy || (needsReason && reason.trim().length < 3)}>
            {busy ? "Working..." : "Confirm"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setAction(null)}>
            Cancel
          </button>
        </form>
      ) : null}
    </div>
  );
}

export default function BusinessPanel() {
  const [status, setStatus] = useState<ListingStatus | "all">("pending");
  const list = useAsync(() => adminBusinessApi.list(status), [status]);
  const sponsorships = useAsync(() => adminBusinessApi.sponsorships(), []);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reviewSponsorship(huntId: string, decision: "approve" | "reject") {
    setError(null);
    try {
      await adminBusinessApi.reviewSponsorship(huntId, decision);
      setMessage(decision === "approve" ? "Sponsor label approved." : "Sponsor label rejected.");
      sponsorships.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <div className="stack">
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="filters">
        <div className="field">
          <label htmlFor="biz-status">Show listings</label>
          <select id="biz-status" value={status} onChange={(e) => setStatus(e.target.value as ListingStatus | "all")}>
            <option value="pending">Waiting for review</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="suspended">Suspended</option>
            <option value="all">All</option>
          </select>
        </div>
      </div>

      {list.loading && !list.data ? <Spinner label="Loading listings..." /> : null}
      {list.error ? <Notice kind="error">{list.error}</Notice> : null}
      {list.data && list.data.items.length === 0 ? <Notice kind="info">Nothing here.</Notice> : null}
      {list.data?.items.map((b) => (
        <Card
          key={b.id}
          b={b}
          onDone={(text) => {
            setMessage(text);
            setError(null);
            list.reload();
          }}
          onError={(text) => setError(text)}
        />
      ))}

      <h2 className="section-title" style={{ margin: 0 }}>Sponsor labels waiting</h2>
      {sponsorships.data && sponsorships.data.items.length === 0 ? <Notice kind="info">No sponsor requests waiting.</Notice> : null}
      {sponsorships.data?.items.map((s) => (
        <div className="card spread" key={s.huntId}>
          <div>
            <strong>{s.huntTitle}</strong>
            <div className="muted small">
              Sponsored by {s.businessName} (owner @{s.ownerUsername}) · {formatDateTime(s.createdAt)}
              {s.message ? ` · "${s.message}"` : ""}
            </div>
          </div>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => void reviewSponsorship(s.huntId, "approve")}>
              Approve
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void reviewSponsorship(s.huntId, "reject")}>
              Reject
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// File: web/src/components/admin/BusinessPanel.tsx
// End of file