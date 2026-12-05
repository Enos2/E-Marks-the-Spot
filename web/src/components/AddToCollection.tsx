/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/AddToCollection.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "Save to collection" window: tick the collections a mark should be in, create a new collection on the spot, and save.
 *
 * DETAILED EXPLANATION:
 *   - Opens with the member's collections (up to 50), each with a tick box already set if the mark is in it.
 *   - "New collection" creates a private collection right away (you can change who sees it later) and ticks it.
 *   - "Save" sends only the DIFFERENCE (which collections to add the mark to, which to remove it from) in one request. Nothing about the mark's own privacy changes: putting a mark into a
 *     collection never makes it visible to more people.
 *   - Works for your own marks and for any mark you are allowed to see (so you can save other people's public marks).
 *
 * CONNECTS TO: lib/collections-api.ts, components/ui.tsx, styles/collections.css.
 */
import { useEffect, useState, type FormEvent } from "react";
import { describeError } from "../lib/api";
import { collectionsApi, type Collection } from "../lib/collections-api";
import { VISIBILITY_LABEL } from "../lib/format";
import { Modal, Notice, Spinner } from "./ui";
import "../styles/collections.css";

interface Row {
  collection: Collection;
  checked: boolean;
}

export default function AddToCollection({ markId, open, onClose, onSaved }: { markId: string; open: boolean; onClose: () => void; onSaved?: () => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    collectionsApi
      .mine({ markId, limit: 50 })
      .then((page) => {
        if (!cancelled) setRows(page.items.map((c) => ({ collection: c, checked: c.containsMark })));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describeError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, markId]);

  function toggle(id: string) {
    setRows((previous) => previous.map((r) => (r.collection.id === id ? { ...r, checked: !r.checked } : r)));
  }

  async function createNew(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = title.trim();
    if (!name) return;
    setError(null);
    setBusy(true);
    try {
      const { collection } = await collectionsApi.create({ title: name, visibility: "private" });
      setRows((previous) => [{ collection: { ...collection, containsMark: false }, checked: true }, ...previous]);
      setTitle("");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    const add = rows.filter((r) => r.checked && !r.collection.containsMark).map((r) => r.collection.id);
    const remove = rows.filter((r) => !r.checked && r.collection.containsMark).map((r) => r.collection.id);
    if (add.length === 0 && remove.length === 0) {
      onClose();
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await collectionsApi.setForMark(markId, { add, remove });
      onSaved?.();
      onClose();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="Save to collection" onClose={onClose}>
      <div className="stack">
        {error ? <Notice kind="error">{error}</Notice> : null}
        {loading ? <Spinner label="Loading your collections..." /> : null}

        {rows.length === 0 && !loading ? <p className="muted">You have no collections yet. Create your first one below.</p> : null}
        <div>
          {rows.map((r) => (
            <label className="collection-pick" key={r.collection.id}>
              <input type="checkbox" checked={r.checked} onChange={() => toggle(r.collection.id)} />
              <span style={{ flex: 1 }}>
                <strong>{r.collection.title}</strong>
                <br />
                <span className="muted small">
                  {r.collection.markCount} mark{r.collection.markCount === 1 ? "" : "s"} · {VISIBILITY_LABEL[r.collection.visibility]}
                </span>
              </span>
            </label>
          ))}
        </div>

        <form className="row" onSubmit={(e) => void createNew(e)} style={{ flexWrap: "nowrap" }}>
          <input type="text" className="grow" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New collection name" aria-label="New collection name" />
          <button type="submit" className="btn btn-secondary" disabled={busy || !title.trim()}>
            Create
          </button>
        </form>

        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? "Saving..." : "Save"}
        </button>
      </div>
    </Modal>
  );
}

// File: web/src/components/AddToCollection.tsx
// End of file