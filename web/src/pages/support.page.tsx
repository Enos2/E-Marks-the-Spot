/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/support.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Support page (/support): write to the team from inside the app, follow the conversation, and see the answers.
 *
 * DETAILED EXPLANATION:
 *   - SIGNED OUT: shows the contact email address and a sign-in link (writing needs an account so we can answer in the app).
 *   - SIGNED IN: a form (kind of message, subject, message) and the list of your messages with their status: Waiting, Answered or Closed. Opening one shows the whole conversation with a box to
 *     reply (a reply reopens it) and a button to close it. When the team answers you also get a notification.
 *   - SAFETY: choosing "A safety concern" shows a clear reminder to call 999 or 112 in an emergency. This inbox is read during working hours and is NOT an emergency service.
 *   - Limits: at most 3 open messages at a time and 5 new messages a day.
 *
 * CONNECTS TO: lib/launch-api.ts (supportApi), lib/legal-content.ts (contact address), lib/auth.tsx, components/ui.tsx.
 */
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { EmptyState, Modal, Notice, PageHeader, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDateTime } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { LEGAL } from "../lib/legal-content";
import { TICKET_CATEGORY_LABEL, supportApi, type Thread, type TicketCategory, type TicketStatus } from "../lib/launch-api";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/support", access: "public", title: "Support" };

const STATUS_LABEL: Record<TicketStatus, string> = { open: "Waiting for us", answered: "Answered", closed: "Closed" };

function ThreadWindow({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const thread = useAsync<Thread>(() => supportApi.get(id), [id]);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await supportApi.reply(id, reply.trim());
      setReply("");
      thread.reload();
      onChanged();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function close() {
    try {
      await supportApi.close(id);
      thread.reload();
      onChanged();
    } catch (err) {
      setError(describeError(err));
    }
  }

  const t = thread.data;
  return (
    <Modal open title={t ? t.ticket.subject : "Message"} onClose={onClose} wide>
      {thread.loading && !t ? <Spinner label="Loading..." /> : null}
      {thread.error ? <Notice kind="error">{thread.error}</Notice> : null}
      {t ? (
        <div className="stack">
          <span className="muted small">
            {TICKET_CATEGORY_LABEL[t.ticket.category]} · {STATUS_LABEL[t.ticket.status]}
          </span>
          {t.messages.map((m) => (
            <div key={m.id} className="card stack" style={{ borderColor: m.authorKind === "staff" ? "var(--brand)" : undefined }}>
              <strong>{m.authorKind === "staff" ? "E Marks the Spot team" : "You"}</strong>
              <p className="pre-wrap" style={{ margin: 0 }}>{m.body}</p>
              <span className="muted small">{formatDateTime(m.createdAt)}</span>
            </div>
          ))}
          {error ? <Notice kind="error">{error}</Notice> : null}
          <form className="stack" onSubmit={send}>
            <div className="field">
              <label htmlFor="support-reply">{t.ticket.status === "closed" ? "Write again to reopen this message" : "Your reply"}</label>
              <textarea id="support-reply" rows={3} maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} required />
            </div>
            <div className="row">
              <button type="submit" className="btn btn-primary" disabled={busy || reply.trim().length === 0}>
                {busy ? "Sending..." : "Send reply"}
              </button>
              {t.ticket.status !== "closed" ? (
                <button type="button" className="btn btn-ghost" onClick={() => void close()}>
                  Close this message
                </button>
              ) : null}
            </div>
          </form>
        </div>
      ) : null}
    </Modal>
  );
}

export default function SupportPage() {
  const { status } = useAuth();
  const signedIn = status === "authenticated";
  const mine = useAsync(() => (signedIn ? supportApi.mine() : Promise.resolve({ items: [] })), [signedIn]);
  const [category, setCategory] = useState<TicketCategory>("question");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await supportApi.create({ category, subject: subject.trim(), body: body.trim() });
      setMessage(result.message);
      setSubject("");
      setBody("");
      mine.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Support" subtitle="Tell us what is wrong or ask a question. We answer inside the app." />

      {!signedIn ? (
        <div className="card settings-card">
          <p style={{ margin: 0 }}>
            <Link to="/login">Sign in</Link> to write to us from the app, or email {LEGAL.contactEmail}. In an emergency call 999 or 112.
          </p>
        </div>
      ) : (
        <>
          {message ? <Notice kind="ok">{message}</Notice> : null}
          {error ? <Notice kind="error">{error}</Notice> : null}
          <form className="card settings-card" onSubmit={send}>
            <h2>Write to us</h2>
            <div className="field">
              <label htmlFor="support-cat">What is it about?</label>
              <select id="support-cat" value={category} onChange={(e) => setCategory(e.target.value as TicketCategory)}>
                {(Object.keys(TICKET_CATEGORY_LABEL) as TicketCategory[]).map((c) => (
                  <option key={c} value={c}>
                    {TICKET_CATEGORY_LABEL[c]}
                  </option>
                ))}
              </select>
            </div>
            {category === "safety" ? (
              <Notice kind="warn">
                <strong>If someone is in danger, call 999 or 112 now.</strong> This inbox is read during working hours and is not an emergency service.
              </Notice>
            ) : null}
            <div className="field">
              <label htmlFor="support-subject">Subject</label>
              <input id="support-subject" type="text" minLength={3} maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="support-body">Your message</label>
              <textarea id="support-body" rows={5} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} required />
            </div>
            <button type="submit" className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy || subject.trim().length < 3 || body.trim().length === 0}>
              {busy ? "Sending..." : "Send"}
            </button>
          </form>

          <h2 className="section-title">Your messages</h2>
          {mine.loading && !mine.data ? <Spinner label="Loading..." /> : null}
          {mine.data && mine.data.items.length === 0 ? (
            <EmptyState icon="💬" title="No messages yet">
              When you write to us, the conversation appears here.
            </EmptyState>
          ) : null}
          {mine.data?.items.map((t) => (
            <div className="card spread" key={t.id}>
              <div>
                <strong>{t.subject}</strong>
                <div className="muted small">
                  {TICKET_CATEGORY_LABEL[t.category]} · {formatDateTime(t.updatedAt)}
                </div>
              </div>
              <div className="row">
                <span className={`badge ${t.status === "answered" ? "" : "badge-neutral"}`}>{STATUS_LABEL[t.status]}</span>
                <button type="button" className="btn btn-secondary" onClick={() => setOpen(t.id)}>
                  Open
                </button>
              </div>
            </div>
          ))}
        </>
      )}

      {open ? <ThreadWindow id={open} onClose={() => setOpen(null)} onChanged={() => mine.reload()} /> : null}
    </>
  );
}

// File: web/src/pages/support.page.tsx
// End of file