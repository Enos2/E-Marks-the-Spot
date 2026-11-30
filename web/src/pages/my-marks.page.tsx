/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/my-marks.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "My Marks" page (/my-marks): the member's own memories, with a personal statistics panel, filters, search and the trash.
 *
 * DETAILED EXPLANATION:
 *   - STATS: total marks, how many are public, kilometres of footsteps recorded, and likes received (marksApi.statsMe).
 *   - TABS: "My marks" and "Trash". Deleting a mark on its page only moves it to the trash; it stays there 30 days and can be restored. After 30 days
 *     the server cleans it up for good. In the trash each card has "Restore" and "Delete forever" (which also removes the photos from the cloud).
 *   - FILTERS: category, who can see it, and a text search over title, description and place. Changing a filter reloads the list from the start.
 *   - PAGING: 12 marks at a time with "Load more" (the server returns a cursor for the next page).
 *   The page appears in the top menu as "My Marks".
 *
 * CONNECTS TO: lib/endpoints.ts (marksApi), components/MarkCard.tsx, components/ui.tsx, lib/hooks.ts.
 *
 * AI NOTE: "Delete forever" cannot be undone; keep the confirmation.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import MarkCard from "../components/MarkCard";
import { EmptyState, LoadMore, Notice, PageHeader, Spinner, Tabs } from "../components/ui";
import { describeError } from "../lib/api";
import { marksApi, type Category, type PublicMark, type Visibility } from "../lib/endpoints";
import { CATEGORY_LABEL, VISIBILITY_LABEL, categoryEmoji } from "../lib/format";
import { useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/marks.css";

export const route: PageRoute = { path: "/my-marks", access: "auth", title: "My Marks", nav: { label: "My Marks", order: 20 } };

type TabId = "mine" | "trash";

export default function MyMarksPage() {
  const stats = useAsync(() => marksApi.statsMe(), []);
  const [tab, setTab] = useState<TabId>("mine");
  const [category, setCategory] = useState<Category | "">("");
  const [visibility, setVisibility] = useState<Visibility | "">("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<PublicMark[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await marksApi.mine({
        limit: 12,
        trash: tab === "trash",
        ...(category ? { category } : {}),
        ...(visibility ? { visibility } : {}),
        ...(q ? { q } : {}),
        ...(cursor ? { cursor } : {}),
      });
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
  }, [tab, category, visibility, q]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQ(search.trim());
  }

  async function restore(id: string) {
    try {
      await marksApi.restore(id);
      setItems((previous) => previous.filter((m) => m.id !== id));
      stats.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  async function eraseForever(id: string) {
    if (!window.confirm("Delete this mark and its photos forever? This cannot be undone.")) return;
    try {
      await marksApi.removePermanently(id);
      setItems((previous) => previous.filter((m) => m.id !== id));
    } catch (err) {
      setError(describeError(err));
    }
  }

  const t = stats.data?.totals;

  return (
    <>
      <PageHeader
        title="My Marks"
        subtitle="Your personal map of memories."
        actions={
          <Link to="/marks/new" className="btn btn-primary">
            📍 Mark a spot
          </Link>
        }
      />

      {t ? (
        <div className="stat-grid">
          <div className="card stat">
            <strong>{t.marks}</strong>
            <span className="muted small">marks</span>
          </div>
          <div className="card stat">
            <strong>{t.public}</strong>
            <span className="muted small">public</span>
          </div>
          <div className="card stat">
            <strong>{(t.trailDistanceM / 1000).toFixed(1)}</strong>
            <span className="muted small">km walked</span>
          </div>
          <div className="card stat">
            <strong>{t.likesReceived}</strong>
            <span className="muted small">likes received</span>
          </div>
        </div>
      ) : null}

      <Tabs<TabId>
        tabs={[
          { id: "mine", label: "My marks" },
          { id: "trash", label: "Trash" },
        ]}
        active={tab}
        onChange={setTab}
      />

      <form className="filters" onSubmit={submitSearch}>
        <div className="field grow">
          <label htmlFor="filter-q">Search</label>
          <input id="filter-q" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Title, description or place" />
        </div>
        <div className="field">
          <label htmlFor="filter-category">Category</label>
          <select id="filter-category" value={category} onChange={(e) => setCategory(e.target.value as Category | "")}>
            <option value="">All</option>
            {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
              <option key={c} value={c}>
                {categoryEmoji(c)} {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="filter-visibility">Visible to</label>
          <select id="filter-visibility" value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility | "")}>
            <option value="">Anyone</option>
            {(Object.keys(VISIBILITY_LABEL) as Visibility[]).map((v) => (
              <option key={v} value={v}>
                {VISIBILITY_LABEL[v]}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn btn-secondary">
          Search
        </button>
      </form>

      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Loading your marks..." /> : null}

      {!loading && items.length === 0 && !error ? (
        tab === "trash" ? (
          <EmptyState icon="🗑️" title="The trash is empty">
            Marks you delete wait here for 30 days before they are removed for good.
          </EmptyState>
        ) : (
          <EmptyState
            icon="📍"
            title="No marks found"
            action={
              <Link to="/marks/new" className="btn btn-primary">
                Mark your first spot
              </Link>
            }
          >
            Try changing the filters, or mark a place you have been.
          </EmptyState>
        )
      ) : null}

      <div className="cards-grid">
        {items.map((mark) => (
          <div key={mark.id} className="card" style={{ padding: 0 }}>
            <MarkCard mark={mark} />
            {tab === "trash" ? (
              <div className="card-actions">
                <button type="button" className="btn btn-primary" onClick={() => void restore(mark.id)}>
                  Restore
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => void eraseForever(mark.id)}>
                  Delete forever
                </button>
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />
    </>
  );
}

// File: web/src/pages/my-marks.page.tsx
// End of file