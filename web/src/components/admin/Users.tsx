/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/Users.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin "Users" section: find any member and manage their account within the admin's rank and permissions.
 *
 * DETAILED EXPLANATION:
 *   LIST: search by name, username or email, filter by status (active, suspended, banned, deleted) and role; 20 rows at a time. Each row shows the member, role and rank,
 *   status, whether the email is verified and two-factor is on, number of marks and last sign-in, and a "Manage" button (disabled for yourself and for people of equal or higher rank).
 *   MANAGE WINDOW: the member's details and counts, and the recent admin actions on them. Actions (shown only if the admin's role has the permission and the account's state allows it):
 *     Suspend / Unsuspend, Ban / Unban, Sign out everywhere, Restore a deleted account (within 30 days), Change role (only to roles strictly BELOW your own rank; a promoted admin
 *     must set up two-factor login before they can sign in), and ERASE PERMANENTLY (removes the account and photos for good; you must type ERASE).
 *   EVERY action needs a written REASON (3 to 500 characters). It is saved with the action in the audit log, together with who did it. The server enforces the rank rule again.
 *
 * CONNECTS TO: lib/endpoints.ts (adminApi), components/admin/AdminContext.tsx (permissions and roles), components/ui.tsx, lib/format.ts.
 *
 * AI NOTE: Erasing is irreversible: keep the typed confirmation.
 */
import { useEffect, useState, type FormEvent } from "react";
import { describeError } from "../../lib/api";
import { adminApi, type AdminUserRow, type AdminUserStatus } from "../../lib/endpoints";
import { formatDate, formatDateTime, timeAgo } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { LoadMore, Modal, Notice, Spinner } from "../ui";
import { useAdmin } from "./AdminContext";
import "../../styles/admin.css";

const STATUSES: AdminUserStatus[] = ["active", "suspended", "banned", "deleted"];
const COUNT_LABELS: Record<string, string> = {
  marks: "Marks",
  publicMarks: "Public marks",
  comments: "Comments",
  hunts: "Hunts created",
  followers: "Followers",
  following: "Following",
  openReportsAgainst: "Open reports against",
  reportsFiled: "Reports filed",
  activeSessions: "Signed-in devices",
};

function StatusBadge({ status }: { status: AdminUserStatus }) {
  if (status === "active") return <span className="badge">Active</span>;
  if (status === "suspended") return <span className="badge badge-warn">Suspended</span>;
  if (status === "banned") return <span className="badge badge-danger">Banned</span>;
  return <span className="badge badge-neutral">Deleted</span>;
}

function UserModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const admin = useAdmin();
  const detail = useAsync(() => adminApi.user(id), [id]);
  const [reason, setReason] = useState("");
  const [newRole, setNewRole] = useState("");
  const [eraseText, setEraseText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>, success: string, closeAfter = false) {
    setError(null);
    setMessage(null);
    if (reason.trim().length < 3) {
      setError("Write a short reason (at least 3 characters). It is saved in the audit log.");
      return;
    }
    setBusy(true);
    try {
      await action();
      setMessage(success);
      onChanged();
      if (closeAfter) onClose();
      else detail.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const data = detail.data;
  const user = data?.user;
  const assignable = admin.roles.filter((r) => r.assignableByYou && r.name !== user?.role && r.name !== "super_admin");

  return (
    <Modal open title={user ? `${user.displayName} (@${user.username})` : "Member"} onClose={onClose} wide>
      {detail.loading && !data ? <Spinner label="Loading member..." /> : null}
      {detail.error ? <Notice kind="error">{detail.error}</Notice> : null}
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      {user && data ? (
        <div className="stack">
          <div className="row">
            <StatusBadge status={user.status} />
            <span className="badge badge-neutral">
              {user.role.replace("_", " ")} · rank {user.rank}
            </span>
            {user.emailVerified ? <span className="badge">Email verified</span> : <span className="badge badge-warn">Email not verified</span>}
            {user.twoFactorEnabled ? <span className="badge">2FA on</span> : <span className="badge badge-neutral">2FA off</span>}
          </div>
          <ul className="fact-list">
            <li>
              <span className="muted">Email</span>
              <strong>{user.email}</strong>
            </li>
            <li>
              <span className="muted">Joined</span>
              <strong>{formatDate(user.createdAt)}</strong>
            </li>
            <li>
              <span className="muted">Last sign-in</span>
              <strong>{user.lastLoginAt ? `${timeAgo(user.lastLoginAt)} (${formatDateTime(user.lastLoginAt)})` : "Never"}</strong>
            </li>
            {user.deletedAt ? (
              <li>
                <span className="muted">Deleted on</span>
                <strong>{formatDate(user.deletedAt)}</strong>
              </li>
            ) : null}
            {Object.entries(user.counts).map(([key, value]) => (
              <li key={key}>
                <span className="muted">{COUNT_LABELS[key] ?? key}</span>
                <strong>{value}</strong>
              </li>
            ))}
          </ul>

          {user.canManage ? (
            <div className="card stack">
              <strong>Actions</strong>
              <div className="field">
                <label htmlFor="admin-reason">Reason (saved in the audit log)</label>
                <input id="admin-reason" type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why are you doing this?" />
              </div>
              <div className="row">
                {user.status === "active" && admin.can("users.suspend") ? (
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run(() => adminApi.suspend(id, reason.trim()), "Account suspended.")}>
                    Suspend
                  </button>
                ) : null}
                {user.status === "suspended" && admin.can("users.suspend") ? (
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run(() => adminApi.unsuspend(id, reason.trim()), "Account is active again.")}>
                    Unsuspend
                  </button>
                ) : null}
                {(user.status === "active" || user.status === "suspended") && admin.can("users.ban") ? (
                  <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void run(() => adminApi.ban(id, reason.trim()), "Account banned.")}>
                    Ban
                  </button>
                ) : null}
                {user.status === "banned" && admin.can("users.ban") ? (
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run(() => adminApi.unban(id, reason.trim()), "Ban lifted.")}>
                    Unban
                  </button>
                ) : null}
                {user.status !== "deleted" && admin.can("users.force_logout") ? (
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run(() => adminApi.forceLogout(id, reason.trim()), "Signed out everywhere.")}>
                    Sign out everywhere
                  </button>
                ) : null}
                {user.status === "deleted" && admin.can("users.delete") ? (
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => adminApi.restoreUser(id, reason.trim()), "Account restored.")}>
                    Restore account
                  </button>
                ) : null}
              </div>

              {admin.can("roles.assign") && user.status === "active" ? (
                <div className="row">
                  <div className="field grow">
                    <label htmlFor="admin-role">Change role (only below your own rank)</label>
                    <select id="admin-role" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                      <option value="">Choose a role...</option>
                      {assignable.map((r) => (
                        <option key={r.name} value={r.name}>
                          {r.name.replace("_", " ")} (rank {r.rank})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy || !newRole}
                    onClick={() =>
                      void run(async () => {
                        const result = await adminApi.changeRole(id, newRole as "user" | "support" | "moderator" | "admin", reason.trim());
                        if (result.twoFactorSetupRequired) setMessage("Role changed. This person must set up two-factor login the next time they sign in.");
                      }, "Role changed. They were signed out and must sign in again.")
                    }
                  >
                    Change role
                  </button>
                </div>
              ) : null}

              {admin.can("users.delete") ? (
                <div className="card stack" style={{ borderColor: "var(--accent)" }}>
                  <strong>Erase permanently</strong>
                  <span className="muted small">Deletes the account, marks, comments and photos for good. This cannot be undone. Type ERASE to confirm.</span>
                  <div className="row">
                    <input type="text" value={eraseText} onChange={(e) => setEraseText(e.target.value)} aria-label="Type ERASE to confirm" placeholder="ERASE" />
                    <button type="button" className="btn btn-danger" disabled={busy || eraseText !== "ERASE"} onClick={() => void run(() => adminApi.eraseUser(id, reason.trim()), "Account erased.", true)}>
                      Erase account
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <Notice kind="info">You cannot manage this account: it is your own, or the person has the same or a higher rank.</Notice>
          )}

          <div className="stack">
            <strong>Recent admin actions on this account</strong>
            {data.history.length === 0 ? <span className="muted">Nothing yet.</span> : null}
            {data.history.map((h, i) => (
              <div key={i} className="small">
                <strong>{h.action}</strong> by {h.by ?? "system"} ({h.role ?? "-"}) · {timeAgo(h.at)}
                {Object.keys(h.details).length > 0 ? <pre className="json-box">{JSON.stringify(h.details, null, 1)}</pre> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export default function Users() {
  const admin = useAdmin();
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<AdminUserStatus | "">("");
  const [role, setRole] = useState("");
  const [items, setItems] = useState<AdminUserRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await adminApi.users({ limit: 20, ...(q ? { q } : {}), ...(status ? { status } : {}), ...(role ? { role } : {}), ...(cursor ? { cursor } : {}) });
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
  }, [q, status, role]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQ(input.trim());
  }

  return (
    <div className="stack">
      <form className="filters" onSubmit={submit}>
        <div className="field grow">
          <label htmlFor="user-q">Search</label>
          <input id="user-q" type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Name, username or email" />
        </div>
        <div className="field">
          <label htmlFor="user-status">Status</label>
          <select id="user-status" value={status} onChange={(e) => setStatus(e.target.value as AdminUserStatus | "")}>
            <option value="">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="user-role">Role</label>
          <select id="user-role" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">All</option>
            {admin.roles.map((r) => (
              <option key={r.name} value={r.name}>
                {r.name.replace("_", " ")}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn btn-primary">
          Search
        </button>
      </form>

      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Loading members..." /> : null}

      <div className="card table-wrap" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Member</th>
              <th>Role</th>
              <th>Status</th>
              <th>Checks</th>
              <th>Marks</th>
              <th>Last sign-in</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((u) => (
              <tr key={u.id}>
                <td>
                  <strong>{u.displayName}</strong>
                  <div className="muted small">
                    @{u.username} · {u.email}
                  </div>
                </td>
                <td>
                  {u.role.replace("_", " ")} <span className="muted small">({u.rank})</span>
                </td>
                <td>
                  <StatusBadge status={u.status} />
                </td>
                <td className="small">
                  {u.emailVerified ? "✉️" : "✉️✗"} {u.twoFactorEnabled ? "🔐" : "🔓"}
                </td>
                <td>{u.marks}</td>
                <td className="small muted">{u.lastLoginAt ? timeAgo(u.lastLoginAt) : "never"}</td>
                <td>
                  <button type="button" className="btn btn-secondary" onClick={() => setSelected(u.id)}>
                    {u.canManage ? "Manage" : "View"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && items.length === 0 && !error ? <p className="muted" style={{ padding: 16 }}>No members found.</p> : null}
      </div>

      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />
      {selected ? <UserModal id={selected} onClose={() => setSelected(null)} onChanged={() => void load()} /> : null}
    </div>
  );
}

// File: web/src/components/admin/Users.tsx
// End of file