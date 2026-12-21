/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/CommunityPanel.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin "Community" section: answer members' support messages, and manage invite codes for the closed beta.
 *
 * DETAILED EXPLANATION:
 *   SUPPORT tab (needs reports.read to read, reports.handle to answer): the list of messages (safety concerns first, then the oldest waiting), filter by Waiting / Answered / Closed. Opening one shows the
 *   conversation, with the member's USERNAME only (never their email). "Send reply" answers (the member is notified and the message becomes Answered); Close and Reopen change the state. Every reply is audited.
 *   INVITES tab (needs system.manage): says whether sign-up is invite-only right now (the server setting BETA_INVITE_REQUIRED), makes 1 to 50 codes with a note and a validity in days, shows the new codes
 *   once to copy, lists every code with its state (unused, used by whom, revoked, expired) and lets you revoke an unused code.
 *
 * CONNECTS TO: lib/launch-api.ts, components/admin/AdminContext.tsx, lib/format.ts, components/ui.tsx, styles/admin.css.
 */
import { useState, type FormEvent } from "react";
import { describeError } from "../../lib/api";
import { formatDateTime, timeAgo } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { TICKET_CATEGORY_LABEL, adminInvitesApi, adminSupportApi, type TicketStatus } from "../../lib/launch-api";
import { Modal, Notice, Spinner, Tabs } from "../ui";
import { useAdmin } from "./AdminContext";
import "../../styles/admin.css";

function SupportTab() {
  const admin = useAdmin();
  const [filter, setFilter] = useState<TicketStatus | "all">("open");
  const list = useAsync(() => adminSupportApi.list(filter), [filter]);
  const [openId, setOpenId] = useState<string | null>(null);
  const thread = useAsync(() => (openId ? adminSupportApi.get(openId) : Promise.resolve(null)), [openId]);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canReply = admin.can("reports.handle");

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!openId) return;
    setBusy(true);
    setError(null);
    try {
      await adminSupportApi.reply(openId, reply.trim());
      setReply("");
      setMessage("Reply sent. The member was notified.");
      thread.reload();
      list.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: TicketStatus) {
    if (!openId) return;
    try {
      await adminSupportApi.setStatus(openId, status);
      thread.reload();
      list.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <div className="stack">
      {message ? <Notice kind="ok">{message}</Notice> : null}
      <div className="filters">
        <div className="field">
          <label htmlFor="sup-filter">Show</label>
          <select id="sup-filter" value={filter} onChange={(e) => setFilter(e.target.value as TicketStatus | "all")}>
            <option value="open">Waiting for us</option>
            <option value="answered">Answered</option>
            <option value="closed">Closed</option>
            <option value="all">All</option>
          </select>
        </div>
      </div>
      {list.loading && !list.data ? <Spinner label="Loading messages..." /> : null}
      {list.error ? <Notice kind="error">{list.error}</Notice> : null}
      {list.data && list.data.items.length === 0 ? <Notice kind="info">No messages here.</Notice> : null}
      {list.data?.items.map((t) => (
        <div className="card spread" key={t.id}>
          <div>
            <strong>{t.subject}</strong> {t.category === "safety" ? <span className="badge badge-danger">Safety</span> : <span className="badge badge-neutral">{TICKET_CATEGORY_LABEL[t.category]}</span>}
            <div className="muted small">
              @{t.username} · {t.messages} message{t.messages === 1 ? "" : "s"} · updated {timeAgo(t.updatedAt)}
            </div>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => { setOpenId(t.id); setMessage(null); setError(null); }}>
            Open
          </button>
        </div>
      ))}

      {openId ? (
        <Modal open title={thread.data ? thread.data.ticket.subject : "Message"} onClose={() => setOpenId(null)} wide>
          {thread.loading && !thread.data ? <Spinner label="Loading..." /> : null}
          {thread.data ? (
            <div className="stack">
              <span className="muted small">
                @{thread.data.ticket.username} · {TICKET_CATEGORY_LABEL[thread.data.ticket.category]} · {thread.data.ticket.status}
              </span>
              {thread.data.ticket.category === "safety" ? <Notice kind="warn">Safety concern. If someone may be in danger, tell them to call 999 or 112, and follow your safety procedure.</Notice> : null}
              {thread.data.messages.map((m) => (
                <div className="card stack" key={m.id} style={{ borderColor: m.authorKind === "staff" ? "var(--brand)" : undefined }}>
                  <strong>{m.authorKind === "staff" ? "Team" : `@${thread.data!.ticket.username}`}</strong>
                  <p className="pre-wrap" style={{ margin: 0 }}>{m.body}</p>
                  <span className="muted small">{formatDateTime(m.createdAt)}</span>
                </div>
              ))}
              {error ? <Notice kind="error">{error}</Notice> : null}
              {canReply ? (
                <form className="stack" onSubmit={send}>
                  <div className="field">
                    <label htmlFor="sup-reply">Your reply (the member is notified)</label>
                    <textarea id="sup-reply" rows={4} maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} required />
                  </div>
                  <div className="row">
                    <button type="submit" className="btn btn-primary" disabled={busy || reply.trim().length === 0}>
                      {busy ? "Sending..." : "Send reply"}
                    </button>
                    {thread.data.ticket.status !== "closed" ? (
                      <button type="button" className="btn btn-secondary" onClick={() => void setStatus("closed")}>
                        Close
                      </button>
                    ) : (
                      <button type="button" className="btn btn-secondary" onClick={() => void setStatus("open")}>
                        Reopen
                      </button>
                    )}
                  </div>
                </form>
              ) : (
                <Notice kind="info">Your role can read messages but not reply.</Notice>
              )}
            </div>
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}

function InvitesTab() {
  const list = useAsync(() => adminInvitesApi.list(), []);
  const [count, setCount] = useState(5);
  const [days, setDays] = useState(14);
  const [note, setNote] = useState("");
  const [fresh, setFresh] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await adminInvitesApi.create(count, note.trim(), days);
      setFresh(result.codes);
      list.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(code: string) {
    try {
      await adminInvitesApi.revoke(code);
      list.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <div className="stack">
      {list.data ? (
        <Notice kind={list.data.required ? "ok" : "info"}>
          {list.data.required ? "Sign-up is INVITE-ONLY right now." : "Sign-up is OPEN right now. To make it invite-only set BETA_INVITE_REQUIRED=true in the server settings and restart."}
        </Notice>
      ) : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <form className="card stack" onSubmit={create}>
        <strong>Make invite codes</strong>
        <div className="row">
          <div className="field">
            <label htmlFor="inv-count">How many (1 to 50)</label>
            <input id="inv-count" type="number" min={1} max={50} value={count} onChange={(e) => setCount(Number(e.target.value))} />
          </div>
          <div className="field">
            <label htmlFor="inv-days">Valid for (days)</label>
            <input id="inv-days" type="number" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} />
          </div>
          <div className="field grow">
            <label htmlFor="inv-note">Note (who are they for?)</label>
            <input id="inv-note" type="text" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Wanjiru, hiking club" />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy || count < 1 || count > 50 || days < 1 || days > 90}>
            {busy ? "Making..." : "Make codes"}
          </button>
        </div>
        {fresh.length > 0 ? (
          <div className="stack">
            <strong>New codes (send each to ONE person):</strong>
            <pre className="json-box">{fresh.join("\n")}</pre>
          </div>
        ) : null}
      </form>

      {list.loading && !list.data ? <Spinner label="Loading codes..." /> : null}
      <div className="card table-wrap" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Note</th>
              <th>State</th>
              <th>Valid until</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data?.items.map((i) => (
              <tr key={i.code}>
                <td>
                  <code>{i.code}</code>
                </td>
                <td className="small">{i.note ?? "-"}</td>
                <td>
                  <span className={`badge ${i.status === "unused" ? "" : "badge-neutral"}`}>{i.status}</span>
                  {i.usedBy ? <div className="muted small">@{i.usedBy}</div> : null}
                </td>
                <td className="small">{formatDateTime(i.expiresAt)}</td>
                <td>
                  {i.status === "unused" ? (
                    <button type="button" className="btn btn-ghost" onClick={() => void revoke(i.code)}>
                      Revoke
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type TabId = "support" | "invites";

export default function CommunityPanel() {
  const admin = useAdmin();
  const tabs: Array<{ id: TabId; label: string }> = [{ id: "support", label: "Support" }];
  if (admin.can("system.manage")) tabs.push({ id: "invites", label: "Invites" });
  const [tab, setTab] = useState<TabId>("support");
  return (
    <div className="stack">
      <Tabs<TabId> tabs={tabs} active={tab} onChange={setTab} />
      {tab === "support" ? <SupportTab /> : <InvitesTab />}
    </div>
  );
}

// File: web/src/components/admin/CommunityPanel.tsx
// End of file