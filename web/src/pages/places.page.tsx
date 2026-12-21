/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/places.page.tsx
 * STATUS: UPDATED FILE - listing cards now show the business logo (approved logos only, loaded with one extra public call after each page of results).
 *
 * PURPOSE:
 *   The Places page (/places): a directory of local businesses (food, places to stay, tours, guides, shops, transport) and the sponsored treasure hunts. Open to everyone, signed in or not.
 *
 * DETAILED EXPLANATION:
 *   - SPONSORED HUNTS: a short list of open hunts that a local business sponsors, each clearly labelled "Sponsored by ...". They link to the hunt.
 *   - DIRECTORY: search by name or description, filter by category, and optionally "Near me" (the GPS is read only when you press the button, used for this search and never stored) with a distance of
 *     5, 10, 25 or 50 km. 12 results at a time with "Load more". Cards show the logo when the business has an approved one.
 *   - ORDER IS PLAIN: listings marked "Featured" come first (they carry a visible label), then the nearest first when you shared a location, otherwise A to Z. Nobody can pay to hide a label, and
 *     nothing records which places you look at.
 *   - "List your place" leads businesses to the management page (they need an account and a verified email).
 *
 * CONNECTS TO: lib/business-api.ts, lib/business-images-api.ts, lib/hooks.ts (getBrowserPosition), lib/format.ts (formatDistance), components/ui.tsx, lib/auth.tsx.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { EmptyState, LoadMore, Notice, PageHeader, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { BUSINESS_CATEGORY_EMOJI, BUSINESS_CATEGORY_LABEL, businessApi, type BusinessCategory, type BusinessSummary } from "../lib/business-api";
import { businessImagesApi } from "../lib/business-images-api";
import { formatDistance } from "../lib/format";
import { getBrowserPosition, useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/places", access: "public", title: "Places", nav: { label: "Places", order: 35 } };

const CATEGORIES = Object.keys(BUSINESS_CATEGORY_LABEL) as BusinessCategory[];
const RADII: Array<5 | 10 | 25 | 50> = [5, 10, 25, 50];

export default function PlacesPage() {
  const { status } = useAuth();
  const sponsored = useAsync(() => businessApi.sponsoredHunts(), []);

  const [input, setInput] = useState("");
  const [applied, setApplied] = useState("");
  const [category, setCategory] = useState<BusinessCategory | "">("");
  const [radius, setRadius] = useState<5 | 10 | 25 | 50>(25);
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [locError, setLocError] = useState<string | null>(null);

  const [items, setItems] = useState<BusinessSummary[]>([]);
  const [logos, setLogos] = useState<Record<string, string>>({});
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load(offset = 0) {
    setLoading(true);
    try {
      const page = await businessApi.directory({
        limit: 12,
        offset,
        ...(applied.length >= 2 ? { q: applied } : {}),
        ...(category ? { category } : {}),
        ...(position ? { lat: position.lat, lng: position.lng, radiusKm: radius } : {}),
      });
      setItems((previous) => (offset > 0 ? [...previous, ...page.items] : page.items));
      setMore(page.hasMore);
      setError(null);
      if (page.items.length > 0) {
        businessImagesApi
          .logos(page.items.map((i) => i.id))
          .then((result) => setLogos((previous) => ({ ...previous, ...result.logos })))
          .catch(() => undefined);
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, category, radius, position?.lat, position?.lng]);

  async function nearMe() {
    setLocError(null);
    try {
      const pos = await getBrowserPosition();
      setPosition({ lat: pos.lat, lng: pos.lng });
    } catch (err) {
      setLocError(err instanceof Error ? err.message : "Could not read your location.");
    }
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setApplied(input.trim());
  }

  return (
    <>
      <PageHeader
        title="Places"
        subtitle="Local food, stays, tours and guides, and treasure hunts that local businesses sponsor."
        actions={
          <Link to={status === "authenticated" ? "/business/manage" : "/login"} className="btn btn-secondary">
            List your place
          </Link>
        }
      />

      {sponsored.data && sponsored.data.items.length > 0 ? (
        <section className="card settings-card" aria-label="Sponsored hunts">
          <h2>Sponsored treasure hunts</h2>
          {sponsored.data.items.map((h) => (
            <div className="settings-row" key={h.huntId}>
              <div>
                <Link to={`/hunts/${h.huntId}`}>
                  <strong>🏆 {h.title}</strong>
                </Link>
                <div className="muted small">
                  <span className="badge badge-neutral">Sponsored</span> by <Link to={`/places/${h.businessSlug}`}>{h.businessName}</Link>
                  {h.message ? ` · ${h.message}` : ""}
                </div>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      <form className="filters" onSubmit={search}>
        <div className="field grow">
          <label htmlFor="places-q">Search places</label>
          <input id="places-q" type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Nyama choma, camping, safari guide..." />
        </div>
        <div className="field">
          <label htmlFor="places-cat">Kind</label>
          <select id="places-cat" value={category} onChange={(e) => setCategory(e.target.value as BusinessCategory | "")}>
            <option value="">All</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {BUSINESS_CATEGORY_EMOJI[c]} {BUSINESS_CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </div>
        {position ? (
          <div className="field">
            <label htmlFor="places-radius">Within</label>
            <select id="places-radius" value={radius} onChange={(e) => setRadius(Number(e.target.value) as 5 | 10 | 25 | 50)}>
              {RADII.map((r) => (
                <option key={r} value={r}>
                  {r} km
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <button type="submit" className="btn btn-primary">
          Search
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => (position ? setPosition(null) : void nearMe())}>
          📍 {position ? "Stop using my location" : "Near me"}
        </button>
      </form>
      {locError ? <Notice kind="warn">{locError}</Notice> : null}
      <p className="muted small" style={{ margin: "0 0 12px" }}>
        Listings marked Featured come first. After that, the nearest come first if you share your location, otherwise A to Z. Nothing records which places you look at.
      </p>

      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Looking for places..." /> : null}
      {!loading && items.length === 0 && !error ? (
        <EmptyState icon="🏪" title="No places found">
          Try other words, another kind of place, or a larger distance. Run a business? List it here.
        </EmptyState>
      ) : null}

      <div className="cards-grid">
        {items.map((b) => (
          <Link to={`/places/${b.slug}`} className="card stack" key={b.id}>
            <div className="spread">
              <span className="row" style={{ flexWrap: "nowrap" }}>
                {logos[b.id] ? <img src={logos[b.id]} alt="" width={44} height={44} loading="lazy" style={{ borderRadius: 10, objectFit: "cover", flex: "none" }} /> : null}
                <strong>
                  {BUSINESS_CATEGORY_EMOJI[b.category]} {b.name}
                </strong>
              </span>
              {b.featured ? <span className="badge">Featured</span> : null}
            </div>
            <span className="muted small">
              {BUSINESS_CATEGORY_LABEL[b.category]}
              {b.addressText ? ` · ${b.addressText}` : ""}
              {b.distanceM !== null ? ` · ${formatDistance(b.distanceM)} away` : ""}
            </span>
            {b.description ? <span className="muted">{b.description.slice(0, 140)}{b.description.length > 140 ? "..." : ""}</span> : null}
          </Link>
        ))}
      </div>
      <LoadMore hasMore={more} loading={loading} onClick={() => void load(items.length)} />
    </>
  );
}

// File: web/src/pages/places.page.tsx
// End of file