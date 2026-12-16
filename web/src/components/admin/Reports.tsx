/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/Reports.tsx
 * STATUS: UPDATED FILE - FIXES the 4 type errors found by "npm run typecheck" (the shared ReportTarget type in lib/endpoints.ts does not list "collection", so this file now treats the type of a report as plain text where it compares it, and casts the filter value when it asks the server). Also understands reports about BUSINESS listings (Places): a 🏪 icon, no decision form, and a link to Admin -> Businesses where those reports are decided.
 *
 * PURPOSE:
 *   The admin "Reports" section: the queue of things members reported (people, marks, comments, photos, collections) and the tools to decide on them.
 *
 * DETAILED EXPLANATION:
 *   - QUEUE: open, resolved or dismissed reports, optionally filtered by what was reported. Each card shows what was reported (a short preview), the reason, who reported it,
 *     how many OPEN reports exist about the same thing, and when. "Review" opens the details.
 *   - REVIEW WINDOW: the report, the other reports about the same thing, and the decision form:
 *       RESOLVE (the report was right) or DISMISS (it was not).
 *       ENFORCEMENT (only when resolving, and only the ones your role allows): hide the content (marks are hidden, comments removed, photos deleted), or suspend or ban the person responsible
 *       (never someone of equal or higher rank). The owner of hidden content is told, without saying who reported.
 *       A short NOTE for the audit log.
 *     Resolving or dismissing closes ALL open reports about the same thing at once.
 *   - COLLECTION REPORTS: "Open" shows the collection. To hide or remove it use Moderation -> Collections (that also closes the report and tells the owner). Here you can still
 *     dismiss the report, or resolve it and suspend or ban the owner.
 *   - BUSINESS REPORTS (Places listings): they are listed here, but they are decided in Admin -> Businesses (Suspend, or Dismiss reports), which closes the report and tells the owner. The
 *     review window therefore shows a link there instead of a decision form.
 *   - Links open the reported mark, collection or profile when the admin may view it.
 *   Every decision is written to the audit log with the admin's name and the note.
 *
 * CONNECTS TO: lib/endpoints.ts (adminApi.reports / report / handleReport), components/admin/AdminContext.tsx, components/ui.tsx.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { describeError } from "../../lib/api";
import { adminApi, type ReportItem, type ReportTarget } from "../../lib/endpoints";
import { timeAgo } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { EmptyState, LoadMore, Modal, Notice, Spinner, Tabs } from "../ui";
import { useAdmin } from "./AdminContext";
import "../../styles/admin.css";

type TabId = "open" | "resolved" | "dismissed";
type Target = "" | "user" | "mark" | "comment" | "media" | "collection";
const TARGET_ICON: Record<string, string> = { user: "👤", mark: "📍", comment: "💬", media: "📸", collection: "🗂️", business: "🏪" };

function previewOf(r: { targetType: string; targetPreview: string | null }): string {
  if (r.targetPreview) return r.targetPreview;
  return r.targetType === "business" ? "(open Admin, Businesses)" : "(no longer available)";
}

function ReviewModal({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const admin = useAdmin();
  const detail = useAsync(() => adminApi.report(id), [id]);
  const [action, setAction] = useState<"resolve" | "dismiss">("resolve");
  const [enforcement, setEnforcement] = useState<"none" | "hide_content" | "suspend_user" | "ban_user">("none");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const report = detail.data?.report;
  // The shared ReportTarget type in lib/endpoints.ts does not list "collection" or "business" (the server accepts both), so the kind of report is compared as plain text.
  const kind: string = report?.targetType ?? "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await adminApi.handleReport(id, { action, ...(note.trim() ? { note: note.trim() } : {}), enforcement: action === "dismiss" ? "none" : enforcement });
      onDone();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  const link =
    report && kind === "mark"
      ? `/marks/${report.targetId}`
      : report && kind === "collection"
        ? `/collections/${report.targetId}`
        : report && kind === "user" && report.targetPreview
          ? `/u/${report.targetPreview}`
          : null;
  const isBusiness = kind === "business";
  const canHideContent = report !== undefined && kind !== "user" && kind !== "collection" && !isBusiness && admin.can("content.moderate");

  return (
    <Modal open title="Review report" onClose={onClose} wide>
      {detail.loading && !detail.data ? <Spinner label="Loading report..." /> : null}
      {detail.error ? <Notice kind="error">{detail.error}</Notice> : null}
      {report && detail.data ? (
        <div className="stack">
          <div className="card stack">
            <div className="row">
              <span style={{ fontSize: "1.5rem" }}>{TARGET_ICON[report.targetType] ?? "🚩"}</span>
              <strong style={{ flex: 1 }}>
                {report.targetType}: {previewOf(report)}
              </strong>
              {link ? (
                <Link to={link} className="btn btn-secondary" target="_blank" rel="noreferrer">
                  Open
                </Link>
              ) : null}
            </div>
            <p className="pre-wrap" style={{ margin: 0 }}>{report.reason}</p>
            <span className="muted small">
              Reported by @{report.reporter} · {timeAgo(report.createdAt)} · {report.openReportsForTarget} open report(s) about this
            </span>
            {report.status !== "open" ? <Notice kind="info">Already {report.status}{report.handledBy ? ` by @${report.handledBy}` : ""}.</Notice> : null}
            {kind === "collection" ? (
              <Notice kind="info">To hide or remove this collection use Moderation, then the Collections tab. That also closes this report and tells the owner.</Notice>
            ) : null}
            {isBusiness ? (
              <div className="stack">
                <Notice kind="info">Reports about a Places listing are decided in Admin, Businesses: Suspend the listing or Dismiss the reports there. That also closes this report and tells the owner.</Notice>
                <Link to="/admin/businesses" className="btn btn-primary" style={{ justifySelf: "start" }}>
                  Go to Businesses
                </Link>
              </div>
            ) : null}
          </div>

          {detail.data.otherReportsForTarget.length > 0 ? (
            <div className="stack">
              <strong>Other reports about the same thing</strong>
              {detail.data.otherReportsForTarget.map((o) => (
                <div className="small" key={o.id}>
                  <strong>@{o.reporter}</strong> ({timeAgo(o.created_at)}): {o.reason}
                </div>
              ))}
            </div>
          ) : null}

          {report.status === "open" && admin.can("reports.handle") && !isBusiness ? (
            <form className="card stack" onSubmit={submit}>
              {error ? <Notice kind="error">{error}</Notice> : null}
              <div className="row">
                <div className="field grow">
                  <label htmlFor="rep-action">Decision</label>
                  <select id="rep-action" value={action} onChange={(e) => setAction(e.target.value as "resolve" | "dismiss")}>
                    <option value="resolve">Resolve: the report is right</option>
                    <option value="dismiss">Dismiss: nothing wrong</option>
                  </select>
                </div>
                {action === "resolve" ? (
                  <div className="field grow">
                    <label htmlFor="rep-enforce">Enforcement</label>
                    <select id="rep-enforce" value={enforcement} onChange={(e) => setEnforcement(e.target.value as typeof enforcement)}>
                      <option value="none">None</option>
                      {canHideContent ? <option value="hide_content">Hide or remove the content</option> : null}
                      {admin.can("users.suspend") ? <option value="suspend_user">Suspend the person responsible</option> : null}
                      {admin.can("users.ban") ? <option value="ban_user">Ban the person responsible</option> : null}
                    </select>
                  </div>
                ) : null}
              </div>
              <div className="field">
                <label htmlFor="rep-note">Note (saved in the audit log)</label>
                <input id="rep-note" type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy} style={{ justifySelf: "start" }}>
                {busy ? "Saving..." : "Save decision"}
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

export default function Reports() {
  const [tab, setTab] = useState<TabId>("open");
  const [target, setTarget] = useState<Target>("");
  const [items, setItems] = useState<ReportItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await adminApi.reports({ limit: 20, status: tab, ...(target ? { targetType: target as ReportTarget } : {}), ...(cursor ? { cursor } : {}) });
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
  }, [tab, target]);

  return (
    <div className="stack">
      <Tabs<TabId>
        tabs={[
          { id: "open", label: "Open" },
          { id: "resolved", label: "Resolved" },
          { id: "dismissed", label: "Dismissed" },
        ]}
        active={tab}
        onChange={setTab}
      />
      <div className="filters">
        <div className="field">
          <label htmlFor="rep-target">About</label>
          <select id="rep-target" value={target} onChange={(e) => setTarget(e.target.value as Target)}>
            <option value="">Everything</option>
            <option value="user">People</option>
            <option value="mark">Marks</option>
            <option value="comment">Comments</option>
            <option value="media">Photos</option>
            <option value="collection">Collections</option>
          </select>
        </div>
      </div>

      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Loading reports..." /> : null}
      {!loading && items.length === 0 && !error ? (
        <EmptyState icon="✅" title={tab === "open" ? "No open reports" : "Nothing here"}>
          {tab === "open" ? "The community is behaving. Nice." : "Handled reports will be listed here."}
        </EmptyState>
      ) : null}

      {items.map((r) => (
        <div className="card row" key={r.id}>
          <span style={{ fontSize: "1.6rem" }}>{TARGET_ICON[r.targetType] ?? "🚩"}</span>
          <div style={{ flex: 1, minWidth: 220 }}>
            <strong>
              {r.targetType}: {previewOf(r)}
            </strong>
            <p className="muted small" style={{ margin: "2px 0" }}>{r.reason.slice(0, 160)}</p>
            <span className="muted small">
              by @{r.reporter} · {timeAgo(r.createdAt)}
              {r.openReportsForTarget > 1 ? ` · ${r.openReportsForTarget} open reports about this` : ""}
            </span>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setSelected(r.id)}>
            Review
          </button>
        </div>
      ))}

      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />
      {selected ? (
        <ReviewModal
          id={selected}
          onClose={() => setSelected(null)}
          onDone={() => {
            setSelected(null);
            void load();
          }}
        />
      ) : null}
    </div>
  );
}

// File: web/src/components/admin/Reports.tsx
// End of file