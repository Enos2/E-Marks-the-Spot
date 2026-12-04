/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/Audit.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin "Audit log" section: the permanent record of sensitive and administrative actions, so the team can see who did what, when and why.
 *
 * DETAILED EXPLANATION:
 *   - Each entry shows the time, the person who acted (and their role at that moment), the action name (for example admin.user_suspended, admin.report_handled, help.request_created,
 *     auth.password_changed, hunt.suspicious_move), what it was done to, the IP address and the request id (for tracing problems in the server logs), and the details (reason, notes).
 *   - FILTERS: by person (username), by action starting with some text (for example "admin."), by target type and target id. Results are newest first, 50 at a time, with "Load older".
 *   - The log can only be added to, never edited from the website. Reading it needs the audit.read permission.
 *
 * CONNECTS TO: lib/endpoints.ts (adminApi.audit), components/ui.tsx.
 */
import { useEffect, useState, type FormEvent } from "react";
import { describeError } from "../../lib/api";
import { adminApi, type AuditItem } from "../../lib/endpoints";
import { formatDateTime } from "../../lib/format";
import { Notice, Spinner } from "../ui";
import "../../styles/admin.css";

export default function Audit() {
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [targetType, setTargetType] = useState("");
  const [targetId, setTargetId] = useState("");
  const [applied, setApplied] = useState({ actor: "", action: "", targetType: "", targetId: "" });
  const [items, setItems] = useState<AuditItem[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load(before?: string) {
    setLoading(true);
    try {
      const page = await adminApi.audit({
        limit: 50,
        ...(applied.actor ? { actor: applied.actor } : {}),
        ...(applied.action ? { action: applied.action } : {}),
        ...(applied.targetType ? { targetType: applied.targetType } : {}),
        ...(applied.targetId ? { targetId: applied.targetId } : {}),
        ...(before ? { before } : {}),
      });
      setItems((previous) => (before ? [...previous, ...page.items] : page.items));
      setNextBefore(page.nextBefore);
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
  }, [applied]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setApplied({ actor: actor.trim().replace(/^@/, ""), action: action.trim(), targetType: targetType.trim(), targetId: targetId.trim() });
  }

  return (
    <div className="stack">
      <form className="filters" onSubmit={submit}>
        <div className="field">
          <label htmlFor="au-actor">Person</label>
          <input id="au-actor" type="text" value={actor} onChange={(e) => setActor(e.target.value)} placeholder="username" />
        </div>
        <div className="field">
          <label htmlFor="au-action">Action starts with</label>
          <input id="au-action" type="text" value={action} onChange={(e) => setAction(e.target.value)} placeholder="admin." />
        </div>
        <div className="field">
          <label htmlFor="au-ttype">Target type</label>
          <input id="au-ttype" type="text" value={targetType} onChange={(e) => setTargetType(e.target.value)} placeholder="user, mark, hunt..." />
        </div>
        <div className="field">
          <label htmlFor="au-tid">Target id</label>
          <input id="au-tid" type="text" value={targetId} onChange={(e) => setTargetId(e.target.value)} />
        </div>
        <button type="submit" className="btn btn-primary">
          Filter
        </button>
      </form>

      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Loading the log..." /> : null}

      <div className="card table-wrap" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>Action</th>
              <th>Target</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {items.map((a) => (
              <tr key={a.id}>
                <td className="small">{formatDateTime(a.at)}</td>
                <td>
                  {a.actor ? `@${a.actor}` : "system"}
                  {a.actorRole ? <div className="muted small">{a.actorRole}</div> : null}
                </td>
                <td>
                  <strong className="small">{a.action}</strong>
                </td>
                <td className="small">
                  {a.targetType ?? "-"}
                  {a.targetId ? <div className="muted" style={{ wordBreak: "break-all" }}>{a.targetId}</div> : null}
                </td>
                <td className="small">
                  {Object.keys(a.details).length > 0 ? (
                    <details>
                      <summary>Show</summary>
                      <pre className="json-box">{JSON.stringify(a.details, null, 1)}</pre>
                    </details>
                  ) : (
                    <span className="muted">-</span>
                  )}
                  <div className="muted">{a.ip ?? ""}{a.requestId ? ` · ${a.requestId.slice(0, 8)}` : ""}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && items.length === 0 && !error ? <p className="muted" style={{ padding: 16 }}>No entries match.</p> : null}
      </div>

      {nextBefore ? (
        <div className="load-more">
          <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => void load(nextBefore)}>
            {loading ? "Loading..." : "Load older"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

// File: web/src/components/admin/Audit.tsx
// End of file