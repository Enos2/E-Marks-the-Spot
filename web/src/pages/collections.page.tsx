/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/collections.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Collections page (/collections): all of the member's collections as cards, and the button to create a new one.
 *
 * DETAILED EXPLANATION:
 *   - Shows up to 12 collections at a time (newest first) with "Load more". Each card shows a photo mosaic, the title, who can see it and how many marks it holds.
 *   - "＋ New collection" opens a small form (title, description, who can see it). After creating, the member goes straight to the new collection to add marks.
 *   - Marks are added from the mark page ("Save to collection") or from inside a collection ("Add marks").
 *   The page appears in the menu as "Collections".
 *
 * CONNECTS TO: lib/collections-api.ts, components/CollectionCard.tsx, CollectionForm.tsx, ui.tsx.
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import CollectionCard from "../components/CollectionCard";
import CollectionForm, { buildCollectionInput, emptyCollectionValues, type CollectionFormValues } from "../components/CollectionForm";
import { EmptyState, LoadMore, Modal, Notice, PageHeader, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { collectionsApi, type Collection } from "../lib/collections-api";
import type { PageRoute } from "../lib/page-registry";
import "../styles/collections.css";

export const route: PageRoute = { path: "/collections", access: "auth", title: "Collections", nav: { label: "Collections", order: 35 } };

export default function CollectionsPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<Collection[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await collectionsApi.mine({ limit: 12, ...(cursor ? { cursor } : {}) });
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
  }, []);

  async function create(values: CollectionFormValues) {
    setCreateError(null);
    setBusy(true);
    try {
      const { collection } = await collectionsApi.create(buildCollectionInput(values));
      navigate(`/collections/${collection.id}`);
    } catch (err) {
      setCreateError(describeError(err));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Collections"
        subtitle="Group your marks into lists: trips, favourites, ideas for next time."
        actions={
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            ＋ New collection
          </button>
        }
      />

      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Loading your collections..." /> : null}
      {!loading && items.length === 0 && !error ? (
        <EmptyState
          icon="🗂️"
          title="No collections yet"
          action={
            <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
              Create your first collection
            </button>
          }
        >
          A collection is a named list of marks, like "Weekend in Naivasha" or "Best nyama choma".
        </EmptyState>
      ) : null}

      <div className="cards-grid">
        {items.map((c) => (
          <CollectionCard key={c.id} collection={c} />
        ))}
      </div>
      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />

      <Modal open={createOpen} title="New collection" onClose={() => setCreateOpen(false)}>
        <CollectionForm initial={emptyCollectionValues()} busy={busy} error={createError} submitLabel="Create collection" onSubmit={(v) => void create(v)} />
      </Modal>
    </>
  );
}

// File: web/src/pages/collections.page.tsx
// End of file