/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/explore.page.tsx
 * STATUS: UPDATED FILE - the Search tab uses the new SearchBox (suggestions as you type, "did you mean ...?"); picking a suggestion searches at once.
 *
 * PURPOSE:
 *   The Explore page (/explore): everything for discovering new places, marks and people.
 *
 * DETAILED EXPLANATION:
 *   FIVE TABS (the address can select one, e.g. /explore?tab=search&q=beach, which is what the top search bar does):
 *     TRENDING        marks that are getting attention right now, plus a "For you" list ranked for this member
 *     SEARCH          words from the title, description, tags or place name, with optional category and tag filters, RANKED BY RELEVANCE (an exact title first), 12 results at a time
 *                     with "Load more". While typing, tags, places and titles are suggested; when nothing matches, "Did you mean ...?" may appear. The place name of a mark whose owner hid
 *                     its exact location is never searchable or suggested to others.
 *     NEARBY          public marks around the member within 1 to 25 km, closest first, shown as a list and on a map. Needs the member to press
 *                     "Use my location" (the GPS is read only then, and never stored)
 *     POPULAR PLACES  places that at least TWO different people have marked near the member (a single person's spot is never shown), with a map
 *     PEOPLE          find explorers by name or username, and a list of explorers worth following
 *   PRIVACY: marks whose owner chose "hide exact location" never appear in Nearby or on the maps here; in lists they show only an approximate area.
 *
 * CONNECTS TO: lib/endpoints.ts (marksApi, recommendationsApi, usersApi), lib/feed-api.ts (ranked search), components/SearchBox.tsx, MarkCard.tsx, MapView.tsx, ui.tsx, lib/hooks.ts.
 *
 * AI NOTE: The server requires a signed-in user for these calls, so the page's access is "auth".
 */
import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import MapView, { type MapPinData } from "../components/MapView";
import MarkCard from "../components/MarkCard";
import SearchBox from "../components/SearchBox";
import { Avatar, EmptyState, LoadMore, Notice, PageHeader, Spinner, Tabs } from "../components/ui";
import { describeError } from "../lib/api";
import { marksApi, recommendationsApi, usersApi, type Category, type PublicMark } from "../lib/endpoints";
import { feedApi } from "../lib/feed-api";
import { CATEGORY_LABEL, categoryEmoji, formatDistance } from "../lib/format";
import { getBrowserPosition, useAsync, type GeoPoint } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/explore", access: "auth", title: "Explore", nav: { label: "Explore", order: 30 } };

type TabId = "trending" | "search" | "nearby" | "places" | "people";
const TABS: Array<{ id: TabId; label: string }> = [
  { id: "trending", label: "Trending" },
  { id: "search", label: "Search" },
  { id: "nearby", label: "Nearby" },
  { id: "places", label: "Popular places" },
  { id: "people", label: "People" },
];
const RADII = [
  { m: 1000, label: "1 km" },
  { m: 2000, label: "2 km" },
  { m: 5000, label: "5 km" },
  { m: 10_000, label: "10 km" },
  { m: 25_000, label: "25 km" },
];
const CATEGORIES = Object.keys(CATEGORY_LABEL) as Category[];

function CategorySelect({ value, onChange, id }: { value: Category | ""; onChange: (value: Category | "") => void; id: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>Category</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as Category | "")}>
        <option value="">All</option>
        {CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {categoryEmoji(c)} {CATEGORY_LABEL[c]}
          </option>
        ))}
      </select>
    </div>
  );
}

function MarkGrid({ marks }: { marks: PublicMark[] }) {
  return (
    <div className="cards-grid">
      {marks.map((m) => (
        <MarkCard key={m.id} mark={m} />
      ))}
    </div>
  );
}

function LocationBar({ position, busy, error, onLocate }: { position: GeoPoint | null; busy: boolean; error: string | null; onLocate: () => void }) {
  return (
    <div className="stack" style={{ marginBottom: 14 }}>
      <div className="row">
        <button type="button" className="btn btn-secondary" onClick={onLocate} disabled={busy}>
          📍 {busy ? "Finding you..." : position ? "Update my location" : "Use my location"}
        </button>
        <span className="muted small">
          {position ? `Using your location (accurate to about ${Math.round(position.accuracy)} m).` : "We read your location only when you press this button."}
        </span>
      </div>
      {error ? <Notice kind="warn">{error}</Notice> : null}
    </div>
  );
}

function TrendingTab() {
  const trending = useAsync(() => recommendationsApi.trending(18), []);
  const forYou = useAsync(() => recommendationsApi.forYou({ limit: 12 }), []);
  return (
    <>
      {trending.error ? <Notice kind="error">{trending.error}</Notice> : null}
      {trending.loading && !trending.data ? <Spinner label="Loading trending marks..." /> : null}
      {trending.data ? (
        trending.data.items.length > 0 ? (
          <MarkGrid marks={trending.data.items} />
        ) : (
          <EmptyState icon="🔥" title="Nothing is trending yet">
            When people share public marks and others like them, they will show up here.
          </EmptyState>
        )
      ) : null}
      {forYou.data && forYou.data.items.length > 0 ? (
        <>
          <h2 className="section-title">For you</h2>
          <MarkGrid marks={forYou.data.items} />
        </>
      ) : null}
    </>
  );
}

function SearchTab({ initialQ }: { initialQ: string }) {
  const [input, setInput] = useState(initialQ);
  const [category, setCategory] = useState<Category | "">("");
  const [tag, setTag] = useState("");
  const [applied, setApplied] = useState<{ q: string; category: Category | ""; tag: string }>({ q: initialQ.trim(), category: "", tag: "" });
  const [items, setItems] = useState<PublicMark[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(cursor?: string) {
    if (applied.q.length < 2) {
      setItems([]);
      setNext(null);
      return;
    }
    setLoading(true);
    try {
      const page = await feedApi.search({
        q: applied.q,
        limit: 12,
        ...(applied.category ? { category: applied.category } : {}),
        ...(applied.tag ? { tag: applied.tag } : {}),
        ...(cursor ? { cursor } : {}),
      });
      const marks = page.items.map((item) => item.mark);
      setItems((previous) => (cursor ? [...previous, ...marks] : marks));
      setNext(page.nextCursor);
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied]);

  useEffect(() => {
    if (initialQ.trim() !== applied.q) {
      setInput(initialQ);
      setApplied((a) => ({ ...a, q: initialQ.trim() }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQ]);

  function searchFor(text: string) {
    setInput(text);
    setApplied({ q: text.trim(), category, tag: tag.trim().toLowerCase().replace(/^#/, "") });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    searchFor(input);
  }

  return (
    <>
      <form className="filters" onSubmit={submit}>
        <div className="field grow">
          <label htmlFor="explore-q">Search words</label>
          <SearchBox id="explore-q" value={input} onChange={setInput} onPick={searchFor} placeholder="Beach, waterfall, nyama choma..." />
        </div>
        <CategorySelect id="explore-category" value={category} onChange={setCategory} />
        <div className="field">
          <label htmlFor="explore-tag">Tag</label>
          <input id="explore-tag" type="text" value={tag} onChange={(e) => setTag(e.target.value)} placeholder="hike" />
        </div>
        <button type="submit" className="btn btn-primary">
          Search
        </button>
      </form>

      {error ? <Notice kind="error">{error}</Notice> : null}
      {applied.q.length < 2 ? <p className="muted">Type at least two letters and press Search.</p> : null}
      {loading && items.length === 0 ? <Spinner label="Searching..." /> : null}
      {applied.q.length >= 2 && !loading && items.length === 0 && !error ? (
        <EmptyState icon="🔎" title="No marks found">
          Try different words, or remove a filter.
        </EmptyState>
      ) : null}
      <MarkGrid marks={items} />
      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void run(next ?? undefined)} />
    </>
  );
}

function NearbyTab({ position, locBusy, locError, onLocate }: { position: GeoPoint | null; locBusy: boolean; locError: string | null; onLocate: () => void }) {
  const [radius, setRadius] = useState(5000);
  const [category, setCategory] = useState<Category | "">("");
  const nearby = useAsync(
    () =>
      position
        ? marksApi.nearby({ lat: position.lat, lng: position.lng, radius, ...(category ? { category } : {}), limit: 30 })
        : Promise.resolve({ items: [] as Awaited<ReturnType<typeof marksApi.nearby>>["items"] }),
    [position?.lat, position?.lng, radius, category],
  );

  const pins: MapPinData[] = (nearby.data?.items ?? []).map((m) => ({
    id: m.id,
    lat: m.location.lat,
    lng: m.location.lng,
    title: m.title,
    subtitle: `${formatDistance(m.distanceM)} away`,
    href: `/marks/${m.id}`,
    emoji: categoryEmoji(m.category),
  }));

  return (
    <>
      <LocationBar position={position} busy={locBusy} error={locError} onLocate={onLocate} />
      {position ? (
        <>
          <div className="filters">
            <div className="field">
              <label htmlFor="nearby-radius">Within</label>
              <select id="nearby-radius" value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
                {RADII.map((r) => (
                  <option key={r.m} value={r.m}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <CategorySelect id="nearby-category" value={category} onChange={setCategory} />
          </div>
          {nearby.error ? <Notice kind="error">{nearby.error}</Notice> : null}
          <MapView height={320} pins={pins} me={position} fit={pins.length > 0} center={position} zoom={13} />
          {nearby.loading && !nearby.data ? <Spinner label="Looking around you..." /> : null}
          {nearby.data && nearby.data.items.length === 0 ? (
            <div style={{ marginTop: 16 }}>
              <EmptyState icon="🧭" title="Nothing marked near you yet">
                Try a bigger distance, or be the first to mark a spot here.
              </EmptyState>
            </div>
          ) : null}
          <div className="cards-grid" style={{ marginTop: 18 }}>
            {nearby.data?.items.map((m) => (
              <div key={m.id} className="stack">
                <MarkCard mark={m} />
                <span className="muted small">📍 {formatDistance(m.distanceM)} from you</span>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}

function PlacesTab({ position, locBusy, locError, onLocate }: { position: GeoPoint | null; locBusy: boolean; locError: string | null; onLocate: () => void }) {
  const [radius, setRadius] = useState(10_000);
  const [category, setCategory] = useState<Category | "">("");
  const places = useAsync(
    () =>
      position
        ? recommendationsApi.places({ lat: position.lat, lng: position.lng, radius, ...(category ? { category } : {}), limit: 20 })
        : Promise.resolve({ items: [] as Awaited<ReturnType<typeof recommendationsApi.places>>["items"] }),
    [position?.lat, position?.lng, radius, category],
  );
  const pins: MapPinData[] = (places.data?.items ?? []).map((p, i) => ({
    id: `${p.name}-${i}`,
    lat: p.location.lat,
    lng: p.location.lng,
    title: p.name,
    subtitle: `${p.people} people · ${p.marks} marks`,
    emoji: categoryEmoji(p.category),
  }));

  return (
    <>
      <LocationBar position={position} busy={locBusy} error={locError} onLocate={onLocate} />
      {position ? (
        <>
          <div className="filters">
            <div className="field">
              <label htmlFor="places-radius">Within</label>
              <select id="places-radius" value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
                {RADII.map((r) => (
                  <option key={r.m} value={r.m}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <CategorySelect id="places-category" value={category} onChange={setCategory} />
          </div>
          <p className="muted small">A place is listed only when at least two different people have marked it.</p>
          {places.error ? <Notice kind="error">{places.error}</Notice> : null}
          <MapView height={300} pins={pins} me={position} fit={pins.length > 0} center={position} zoom={12} />
          {places.loading && !places.data ? <Spinner label="Finding popular places..." /> : null}
          {places.data && places.data.items.length === 0 ? (
            <div style={{ marginTop: 16 }}>
              <EmptyState icon="📍" title="No popular places here yet">
                Try a bigger distance or another category.
              </EmptyState>
            </div>
          ) : null}
          <div className="card" style={{ marginTop: 16 }}>
            {places.data?.items.map((p, i) => (
              <div className="place-item" key={`${p.name}-${i}`}>
                <span className="place-emoji">{categoryEmoji(p.category)}</span>
                <div>
                  <strong>{p.name}</strong>
                  <div className="muted small">
                    {p.people} people · {p.marks} marks · {p.likes} likes
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}

function PeopleTab() {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const results = useAsync(() => (query.length >= 2 ? usersApi.search(query) : Promise.resolve({ items: [] })), [query]);
  const suggested = useAsync(() => recommendationsApi.people(10), []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQuery(input.trim());
  }

  return (
    <>
      <form className="filters" onSubmit={submit}>
        <div className="field grow">
          <label htmlFor="people-q">Find an explorer</label>
          <input id="people-q" type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Name or username" />
        </div>
        <button type="submit" className="btn btn-primary">
          Search
        </button>
      </form>

      {query.length >= 2 ? (
        <div className="card">
          {results.loading && !results.data ? <Spinner label="Searching..." /> : null}
          {results.error ? <Notice kind="error">{results.error}</Notice> : null}
          {results.data && results.data.items.length === 0 ? <p className="muted">Nobody found for "{query}".</p> : null}
          {results.data?.items.map((p) => (
            <div className="person-row" key={p.id}>
              <Avatar person={p} size={42} />
              <div>
                <Link to={`/u/${p.username}`}>
                  <strong>{p.displayName}</strong>
                </Link>
                <div className="muted small">@{p.username}</div>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {suggested.data && suggested.data.items.length > 0 ? (
        <>
          <h2 className="section-title">Explorers to follow</h2>
          <div className="card">
            {suggested.data.items.map((p) => (
              <div className="person-row" key={p.id}>
                <Avatar person={p} size={42} />
                <div>
                  <Link to={`/u/${p.username}`}>
                    <strong>{p.displayName}</strong>
                  </Link>
                  <div className="muted small">
                    @{p.username} · {p.reason}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}

export default function ExplorePage() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const requested = params.get("tab");
  const tab = (TABS.some((t) => t.id === requested) ? requested : q ? "search" : "trending") as TabId;

  const [position, setPosition] = useState<GeoPoint | null>(null);
  const [locBusy, setLocBusy] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);

  async function locate() {
    setLocError(null);
    setLocBusy(true);
    try {
      setPosition(await getBrowserPosition());
    } catch (err) {
      setLocError(err instanceof Error ? err.message : "Could not read your location.");
    } finally {
      setLocBusy(false);
    }
  }

  function changeTab(id: TabId) {
    setParams(id === "search" && q ? { tab: id, q } : { tab: id });
  }

  return (
    <>
      <PageHeader title="Explore" subtitle="Discover places, marks and explorers." />
      <Tabs<TabId> tabs={TABS} active={tab} onChange={changeTab} />
      {tab === "trending" ? <TrendingTab /> : null}
      {tab === "search" ? <SearchTab initialQ={q} /> : null}
      {tab === "nearby" ? <NearbyTab position={position} locBusy={locBusy} locError={locError} onLocate={() => void locate()} /> : null}
      {tab === "places" ? <PlacesTab position={position} locBusy={locBusy} locError={locError} onLocate={() => void locate()} /> : null}
      {tab === "people" ? <PeopleTab /> : null}
    </>
  );
}

// File: web/src/pages/explore.page.tsx
// End of file