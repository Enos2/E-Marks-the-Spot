/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/collection-detail.page.tsx
 * STATUS: UPDATED FILE - adds the "Report" button for other people's collections (with its window) and a notice for the owner when a moderator hid or removed the collection.
 *
 * PURPOSE:
 *   The page of one collection (/collections/:id): its marks, and for the owner the tools to manage it.
 *
 * DETAILED EXPLANATION:
 *   EVERYONE WHO MAY SEE IT: the title, description, owner, who can see it, and the marks inside as cards (12 at a time, newest first). Marks the viewer may not see are simply absent,
 *   so the count may be lower than what the owner sees. A collection the viewer may not see shows "not found" (the server never confirms it exists).
 *   OTHER PEOPLE'S COLLECTIONS: a "Report" button opens a small window where the member explains the problem; the moderators receive it.
 *   THE OWNER ALSO GETS: "Add marks" (a window listing their own marks, searchable, with an Add button per mark), "Edit" (title, description, who can see it), "Delete" (the marks themselves are kept),
 *   "Remove" under each mark card, and, for public collections, a link to copy and share. If a moderator hid or removed the collection, a notice tells the owner that nobody else can see it.
 *
 * CONNECTS TO: lib/collections-api.ts, lib/endpoints.ts (marksApi.mine), components/MarkCard.tsx, CollectionForm.tsx, ui.tsx.
 *
 * AI NOTE: The server enforces ownership and visibility; the buttons are hidden for non-owners only for convenience.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import CollectionForm, { buildCollectionPatch, valuesFromCollection, type CollectionFormValues } from "../components/CollectionForm";
import MarkCard from "../components/MarkCard";
import { EmptyState, LoadMore, Modal, Notice, PageHeader, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { collectionsApi, type Collection } from "../lib/collections-api";
import { marksApi, type PublicMark } from "../lib/endpoints";
import { VISIBILITY_LABEL, categoryEmoji } from "../lib/format";
import type { PageRoute } from "../lib/page-registry";
import "../styles/collections.css";

export const route: PageRoute = { path: "/collections/:id", access: "auth", title: "Collection" };

function AddMarksModal({ collectionId, onClose, onAdded }: { collectionId: string; onClose: () => void; onAdded: () => void }) {
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<PublicMark[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await marksApi.mine({ limit: 20, ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) });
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
  }, [q]);

  async function add(markId: string) {
    setError(null);
    try {
      await collectionsApi.addMark(collectionId, markId);
      setAdded((previous) => new Set(previous).add(markId));
      onAdded();
    } catch (err) {
      setError(describeError(err));
    }
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQ(input.trim());
  }

  return (
    <Modal open title="Add marks" onClose={onClose} wide>
      <div className="stack">
        <form className="row" onSubmit={search} style={{ flexWrap: "nowrap" }}>
          <input type="search" className="grow" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Search your marks" aria-label="Search your marks" />
          <button type="submit" className="btn btn-secondary">
            Search
          </button>
        </form>
        {error ? <Notice kind="error">{error}</Notice> : null}
        {loading && items.length === 0 ? <Spinner label="Loading your marks..." /> : null}
        {!loading && items.length === 0 && !error ? <p className="muted">No marks found.</p> : null}
        <div>
          {items.map((m) => (
            <div className="collection-pick" key={m.id}>
              <span style={{ fontSize: "1.4rem" }}>{categoryEmoji(m.category)}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <strong>{m.title}</strong>
                <br />
                <span className="muted small">{VISIBILITY_LABEL[m.visibility]}</span>
              </span>
              {added.has(m.id) ? (
                <span className="badge">Added ✓</span>
              ) : (
                <button type="button" className="btn btn-secondary" onClick={() => void add(m.id)}>
                  Add
                </button>
              )}
            </div>
          ))}
        </div>
        <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />
      </div>
    </Modal>
  );
}

function ReportModal({ collectionId, onClose }: { collectionId: string; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (reason.trim().length < 3) return setError("Please explain the problem in a few words.");
    setBusy(true);
    try {
      await collectionsApi.report(collectionId, reason.trim());
      setSent(true);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title="Report this collection" onClose={onClose}>
      {sent ? (
        <div className="stack">
          <Notice kind="ok">Thank you. The moderators will look at it. The owner is not told who reported it.</Notice>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      ) : (
        <form className="stack" onSubmit={submit} noValidate>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div className="field">
            <label htmlFor="col-report">What is wrong with it?</label>
            <textarea id="col-report" rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Sending..." : "Send report"}
          </button>
        </form>
      )}
    </Modal>
  );
}

export default function CollectionDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [collection, setCollection] = useState<Collection | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [marks, setMarks] = useState<PublicMark[]>([]);
  const [marksNext, setMarksNext] = useState<string | null>(null);
  const [marksLoading, setMarksLoading] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadCollection = useCallback(async () => {
    try {
      const result = await collectionsApi.get(id);
      setCollection(result.collection);
      setError(null);
    } catch (err) {
      setCollection(null);
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  async function loadMarks(cursor?: string) {
    setMarksLoading(true);
    try {
      const page = await collectionsApi.marks(id, { limit: 12, ...(cursor ? { cursor } : {}) });
      setMarks((previous) => (cursor ? [...previous, ...page.items] : page.items));
      setMarksNext(page.nextCursor);
    } catch (err) {
      setMessage(describeError(err));
    } finally {
      setMarksLoading(false);
    }
  }

  useEffect(() => {
    setLoading(true);
    setMarks([]);
    void loadCollection();
    void loadMarks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function saveEdit(values: CollectionFormValues) {
    setEditError(null);
    setEditBusy(true);
    try {
      const result = await collectionsApi.update(id, buildCollectionPatch(values));
      setCollection(result.collection);
      setEditOpen(false);
    } catch (err) {
      setEditError(describeError(err));
    } finally {
      setEditBusy(false);
    }
  }

  async function deleteCollection() {
    if (!collection || !window.confirm(`Delete the collection "${collection.title}"? Your marks are kept.`)) return;
    try {
      await collectionsApi.remove(id);
      navigate("/collections", { replace: true });
    } catch (err) {
      setMessage(describeError(err));
    }
  }

  async function removeMark(markId: string) {
    try {
      await collectionsApi.removeMark(id, markId);
      setMarks((previous) => previous.filter((m) => m.id !== markId));
      void loadCollection();
    } catch (err) {
      setMessage(describeError(err));
    }
  }

  if (loading && !collection) return <Spinner label="Opening the collection..." />;
  if (error || !collection) {
    return (
      <EmptyState
        icon="🗂️"
        title="Collection not found"
        action={
          <Link to="/collections" className="btn btn-primary">
            Back to collections
          </Link>
        }
      >
        {error ?? "It may be private, or it may have been deleted."}
      </EmptyState>
    );
  }

  const link = `${window.location.origin}/collections/${collection.id}`;

  return (
    <div className="stack">
      <PageHeader
        title={collection.title}
        subtitle={`${VISIBILITY_LABEL[collection.visibility]} · ${collection.markCount} mark${collection.markCount === 1 ? "" : "s"} · by @${collection.owner.username}`}
        actions={
          collection.isMine ? (
            <div className="row">
              <button type="button" className="btn btn-primary" onClick={() => setAddOpen(true)}>
                ＋ Add marks
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setEditOpen(true)}>
                ✏️ Edit
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void deleteCollection()}>
                🗑️ Delete
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={() => setReportOpen(true)}>
              🚩 Report
            </button>
          )
        }
      />
      {message ? <Notice kind="info">{message}</Notice> : null}
      {collection.isMine && collection.moderationStatus !== "ok" ? (
        <Notice kind="warn">
          A moderator {collection.moderationStatus === "hidden" ? "hid" : "removed"} this collection because it broke the community rules. Nobody else can see it. Check your notifications for the reason.
        </Notice>
      ) : null}
      {collection.description ? <p className="pre-wrap" style={{ margin: 0 }}>{collection.description}</p> : null}

      {collection.isMine && collection.visibility === "public" && collection.moderationStatus === "ok" ? (
        <div className="card row">
          <span className="muted small grow">Share this collection: {link}</span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              void navigator.clipboard.writeText(link);
              setCopied(true);
            }}
          >
            {copied ? "Copied!" : "Copy link"}
          </button>
        </div>
      ) : null}

      {marks.length === 0 && !marksLoading ? (
        <EmptyState icon="📍" title="No marks to show here">
          {collection.isMine ? "Use “Add marks” above, or “Save to collection” on any mark page." : "This collection has no marks you can see."}
        </EmptyState>
      ) : null}

      <div className="cards-grid">
        {marks.map((m) => (
          <div className="stack" key={m.id}>
            <MarkCard mark={m} />
            {collection.isMine ? (
              <button type="button" className="btn btn-ghost" onClick={() => void removeMark(m.id)}>
                Remove from collection
              </button>
            ) : null}
          </div>
        ))}
      </div>
      <LoadMore hasMore={marksNext !== null} loading={marksLoading} onClick={() => void loadMarks(marksNext ?? undefined)} />

      <Modal open={editOpen} title="Edit collection" onClose={() => setEditOpen(false)}>
        <CollectionForm initial={valuesFromCollection(collection)} busy={editBusy} error={editError} submitLabel="Save changes" onSubmit={(v) => void saveEdit(v)} />
      </Modal>

      {addOpen ? (
        <AddMarksModal
          collectionId={id}
          onClose={() => {
            setAddOpen(false);
            void loadMarks();
            void loadCollection();
          }}
          onAdded={() => undefined}
        />
      ) : null}

      {reportOpen ? <ReportModal collectionId={id} onClose={() => setReportOpen(false)} /> : null}
    </div>
  );
}

// File: web/src/pages/collection-detail.page.tsx
// End of file