/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/Moderation.tsx
 * STATUS: UPDATED FILE - adds a "Collections" tab (shared collections: hide, remove or restore).
 *
 * PURPOSE:
 *   The admin "Moderation" section: look through marks, treasure hunts and collections and hide, remove or restore them when they break the community rules.
 *
 * DETAILED EXPLANATION:
 *   THREE TABS (each shown only if the admin's role has the permission: content.moderate for marks and collections, hunts.manage for hunts).
 *   MARKS: search by words or owner, filter by state (visible, hidden, removed). Each row shows the title, a snippet, the owner, who can see it, likes and comments, whether it is in its owner's trash, and its state.
 *   HUNTS: search by title, filter by state. Each row shows the title, owner, status, players and checkpoints.
 *   COLLECTIONS: search by title, description or owner, filter by state. Only SHARED collections (friends or public) are listed: a private collection is visible to nobody but its owner, so there is
 *   nothing to moderate and moderators never see its title. Each row shows the title, a snippet, the owner, who can see it, how many marks it holds and its state.
 *   "Moderate" opens a small window: choose VISIBLE (restore), HIDDEN or REMOVED, and give a reason. The owner receives a notification with the reason (their item is hidden from everyone else).
 *   Removing a running hunt also ends it. Hiding or removing a collection also closes the open reports about it. The reason and the admin are saved in the audit log.
 *
 * CONNECTS TO: lib/endpoints.ts (adminApi.marks / moderateMark / hunts / moderateHunt), lib/admin-collections-api.ts, components/admin/AdminContext.tsx, components/ui.tsx.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { describeError } from "../../lib/api";
import { adminCollectionsApi, type AdminCollectionRow } from "../../lib/admin-collections-api";
import { adminApi, type Moderation as ModerationState, type Page } from "../../lib/endpoints";
import { timeAgo } from "../../lib/format";
import { LoadMore, Modal, Notice, Spinner, Tabs } from "../ui";
import { useAdmin } from "./AdminContext";
import "../../styles/admin.css";

type MarkRow = Page<{ id: string; title: string; snippet: string | null; visibility: string; moderation: ModerationState; owner: string; likes: number; comments: number; createdAt: string; inTrash: boolean }>["items"][number];
type HuntRow = Page<{ id: string; title: string; visibility: string; status: string; moderation: ModerationState; owner: string; players: number; checkpoints: number; createdAt: string }>["items"][number];
type TabId = "marks" | "hunts" | "collections";

function StateBadge({ state }: { state: ModerationState }) {
  if (state === "ok") return <span className="badge">Visible</span>;
  if (state === "hidden") return <span className="badge badge-warn">Hidden</span>;
  return <span className="badge badge-danger">Removed</span>;
}

function ModerateModal({ kind, id, title, current, onClose, onDone }: { kind: TabId; id: string; title: string; current: ModerationState; onClose: () => void; onDone: () => void }) {
  const [status, setStatus] = useState<ModerationState>(current === "ok" ? "hidden" : "ok");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (reason.trim().length < 3) return setError("Write a short reason (at least 3 characters).");
    setBusy(true);
    try {
      if (kind === "marks") await adminApi.moderateMark(id, status, reason.trim());
      else if (kind === "hunts") await adminApi.moderateHunt(id, status, reason.trim());
      else await adminCollectionsApi.moderate(id, status, reason.trim());
      onDone();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  return (
    <Modal open title={`Moderate: ${title.slice(0, 50)}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <div className="field">
          <label htmlFor="mod-status">New state</label>
          <select id="mod-status" value={status} onChange={(e) => setStatus(e.target.value as ModerationState)}>
            <option value="ok">Visible (restore)</option>
            <option value="hidden">Hidden</option>
            <option value="removed">Removed</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="mod-reason">Reason (the owner is told; saved in the audit log)</label>
          <input id="mod-reason" type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} required />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving..." : "Save"}
        </button>
      </form>
    </Modal>
  );
}

function MarksList() {
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [moderation, setModeration] = useState<ModerationState | "">("");
  const [items, setItems] = useState<MarkRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<MarkRow | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await adminApi.marks({ limit: 20, ...(q ? { q } : {}), ...(moderation ? { moderation } : {}), ...(cursor ? { cursor } : {}) });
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
  }, [q, moderation]);

  return (
    <div className="stack">
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(input.trim());
        }}
      >
        <div className="field grow">
          <label htmlFor="mm-q">Search marks</label>
          <input id="mm-q" type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Title or description" />
        </div>
        <div className="field">
          <label htmlFor="mm-state">State</label>
          <select id="mm-state" value={moderation} onChange={(e) => setModeration(e.target.value as ModerationState | "")}>
            <option value="">All</option>
            <option value="ok">Visible</option>
            <option value="hidden">Hidden</option>
            <option value="removed">Removed</option>
          </select>
        </div>
        <button type="submit" className="btn btn-primary">
          Search
        </button>
      </form>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Loading marks..." /> : null}
      <div className="card table-wrap" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Mark</th>
              <th>Owner</th>
              <th>Seen by</th>
              <th>❤️ 💬</th>
              <th>State</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((m) => (
              <tr key={m.id}>
                <td>
                  <Link to={`/marks/${m.id}`}>
                    <strong>{m.title}</strong>
                  </Link>
                  {m.snippet ? <div className="muted small">{m.snippet.slice(0, 90)}</div> : null}
                  <div className="muted small">{timeAgo(m.createdAt)}{m.inTrash ? " · in trash" : ""}</div>
                </td>
                <td>@{m.owner}</td>
                <td>{m.visibility}</td>
                <td>
                  {m.likes} · {m.comments}
                </td>
                <td>
                  <StateBadge state={m.moderation} />
                </td>
                <td>
                  <button type="button" className="btn btn-secondary" onClick={() => setSelected(m)}>
                    Moderate
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && items.length === 0 && !error ? <p className="muted" style={{ padding: 16 }}>No marks found.</p> : null}
      </div>
      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />
      {selected ? (
        <ModerateModal
          kind="marks"
          id={selected.id}
          title={selected.title}
          current={selected.moderation}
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

function HuntsList() {
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [moderation, setModeration] = useState<ModerationState | "">("");
  const [items, setItems] = useState<HuntRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<HuntRow | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await adminApi.hunts({ limit: 20, ...(q ? { q } : {}), ...(moderation ? { moderation } : {}), ...(cursor ? { cursor } : {}) });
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
  }, [q, moderation]);

  return (
    <div className="stack">
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(input.trim());
        }}
      >
        <div className="field grow">
          <label htmlFor="mh-q">Search hunts</label>
          <input id="mh-q" type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Title" />
        </div>
        <div className="field">
          <label htmlFor="mh-state">State</label>
          <select id="mh-state" value={moderation} onChange={(e) => setModeration(e.target.value as ModerationState | "")}>
            <option value="">All</option>
            <option value="ok">Visible</option>
            <option value="hidden">Hidden</option>
            <option value="removed">Removed</option>
          </select>
        </div>
        <button type="submit" className="btn btn-primary">
          Search
        </button>
      </form>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Loading hunts..." /> : null}
      <div className="card table-wrap" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Hunt</th>
              <th>Creator</th>
              <th>Status</th>
              <th>Players</th>
              <th>State</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((h) => (
              <tr key={h.id}>
                <td>
                  <Link to={`/hunts/${h.id}`}>
                    <strong>{h.title}</strong>
                  </Link>
                  <div className="muted small">{h.visibility} · {h.checkpoints} checkpoints · {timeAgo(h.createdAt)}</div>
                </td>
                <td>@{h.owner}</td>
                <td>{h.status}</td>
                <td>{h.players}</td>
                <td>
                  <StateBadge state={h.moderation} />
                </td>
                <td>
                  <button type="button" className="btn btn-secondary" onClick={() => setSelected(h)}>
                    Moderate
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && items.length === 0 && !error ? <p className="muted" style={{ padding: 16 }}>No hunts found.</p> : null}
      </div>
      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />
      {selected ? (
        <ModerateModal
          kind="hunts"
          id={selected.id}
          title={selected.title}
          current={selected.moderation}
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

function CollectionsList() {
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [moderation, setModeration] = useState<ModerationState | "">("");
  const [items, setItems] = useState<AdminCollectionRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AdminCollectionRow | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await adminCollectionsApi.list({ limit: 20, ...(q ? { q } : {}), ...(moderation ? { moderation } : {}), ...(cursor ? { cursor } : {}) });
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
  }, [q, moderation]);

  return (
    <div className="stack">
      <p className="muted small" style={{ margin: 0 }}>Only shared collections (friends or public) are listed. Private collections are visible to nobody but their owner.</p>
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(input.trim());
        }}
      >
        <div className="field grow">
          <label htmlFor="mc-q">Search collections</label>
          <input id="mc-q" type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Title, description or owner" />
        </div>
        <div className="field">
          <label htmlFor="mc-state">State</label>
          <select id="mc-state" value={moderation} onChange={(e) => setModeration(e.target.value as ModerationState | "")}>
            <option value="">All</option>
            <option value="ok">Visible</option>
            <option value="hidden">Hidden</option>
            <option value="removed">Removed</option>
          </select>
        </div>
        <button type="submit" className="btn btn-primary">
          Search
        </button>
      </form>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Loading collections..." /> : null}
      <div className="card table-wrap" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Collection</th>
              <th>Owner</th>
              <th>Seen by</th>
              <th>Marks</th>
              <th>State</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id}>
                <td>
                  <Link to={`/collections/${c.id}`}>
                    <strong>{c.title}</strong>
                  </Link>
                  {c.snippet ? <div className="muted small">{c.snippet.slice(0, 90)}</div> : null}
                  <div className="muted small">{timeAgo(c.createdAt)}</div>
                </td>
                <td>@{c.owner}</td>
                <td>{c.visibility}</td>
                <td>{c.markCount}</td>
                <td>
                  <StateBadge state={c.moderation} />
                </td>
                <td>
                  <button type="button" className="btn btn-secondary" onClick={() => setSelected(c)}>
                    Moderate
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && items.length === 0 && !error ? <p className="muted" style={{ padding: 16 }}>No shared collections found.</p> : null}
      </div>
      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />
      {selected ? (
        <ModerateModal
          kind="collections"
          id={selected.id}
          title={selected.title}
          current={selected.moderation}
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

export default function Moderation() {
  const admin = useAdmin();
  const tabs: Array<{ id: TabId; label: string }> = [];
  if (admin.can("content.moderate")) tabs.push({ id: "marks", label: "Marks" });
  if (admin.can("hunts.manage")) tabs.push({ id: "hunts", label: "Hunts" });
  if (admin.can("content.moderate")) tabs.push({ id: "collections", label: "Collections" });
  const [tab, setTab] = useState<TabId>(tabs[0]?.id ?? "marks");

  if (tabs.length === 0) return <Notice kind="warn">Your role cannot moderate content.</Notice>;
  const active = tabs.some((t) => t.id === tab) ? tab : tabs[0]!.id;

  return (
    <div className="stack">
      <Tabs<TabId> tabs={tabs} active={active} onChange={setTab} />
      {active === "marks" ? <MarksList /> : null}
      {active === "hunts" ? <HuntsList /> : null}
      {active === "collections" ? <CollectionsList /> : null}
    </div>
  );
}

// File: web/src/components/admin/Moderation.tsx
// End of file