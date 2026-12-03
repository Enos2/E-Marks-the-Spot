/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/map.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The full Map page (/map): a large interactive map of marks that loads the marks for the area the member is looking at.
 *
 * DETAILED EXPLANATION:
 *   - Whenever the map stops moving, the page asks the server for the marks inside the visible rectangle (up to 200 pins) and draws them as emoji pins.
 *     Clicking a pin opens a small card with a link to the mark. Only the NEWEST request counts, so fast panning never shows old results.
 *   - If the map is zoomed out so far that the area is larger than 10 degrees, no request is sent and a hint asks the member to zoom in (the server
 *     limits the area to protect everyone's data and speed).
 *   - FILTERS: category, and "only my marks". "Use my location" flies the map to the member (the GPS is read only when pressed) and shows a blue dot.
 *   - PRIVACY: marks whose owner chose "hide exact location" are never returned for the map (except to their owner, who sees them on their own account).
 *   The page appears in the menu as "Map" and is the Map button of the phone's bottom bar.
 *
 * CONNECTS TO: components/MapView.tsx, lib/endpoints.ts (marksApi.map), lib/hooks.ts, components/ui.tsx.
 *
 * AI NOTE: Latitude and longitude are clamped to valid ranges before the request because a map panned past the date line reports out-of-range longitudes.
 */
import { useCallback, useRef, useState } from "react";
import MapView, { type MapBounds, type MapPinData } from "../components/MapView";
import { Notice, PageHeader } from "../components/ui";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { marksApi, type Category, type MapPin } from "../lib/endpoints";
import { CATEGORY_LABEL, categoryEmoji } from "../lib/format";
import { getBrowserPosition, type GeoPoint } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/map", access: "auth", title: "Map", nav: { label: "Map", order: 25 } };

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export default function MapPage() {
  const { user } = useAuth();
  const [pins, setPins] = useState<MapPin[]>([]);
  const [category, setCategory] = useState<Category | "">("");
  const [mineOnly, setMineOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tooWide, setTooWide] = useState(false);
  const [position, setPosition] = useState<GeoPoint | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number; zoom?: number; nonce: number } | null>(null);
  const [locError, setLocError] = useState<string | null>(null);
  const latest = useRef(0);

  const onBounds = useCallback((b: MapBounds) => {
    const minLat = clamp(b.minLat, -90, 90);
    const maxLat = clamp(b.maxLat, -90, 90);
    const minLng = clamp(b.minLng, -180, 180);
    const maxLng = clamp(b.maxLng, -180, 180);
    if (maxLat - minLat > 10 || maxLng - minLng > 10 || maxLat <= minLat || maxLng <= minLng) {
      setTooWide(true);
      return;
    }
    setTooWide(false);
    const id = ++latest.current;
    setLoading(true);
    marksApi
      .map({ minLat, minLng, maxLat, maxLng, limit: 200 })
      .then((result) => {
        if (id === latest.current) {
          setPins(result.items);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (id === latest.current) setError(describeError(err));
      })
      .finally(() => {
        if (id === latest.current) setLoading(false);
      });
  }, []);

  async function locate() {
    setLocError(null);
    try {
      const pos = await getBrowserPosition();
      setPosition(pos);
      setFocus({ lat: pos.lat, lng: pos.lng, zoom: 14, nonce: Date.now() });
    } catch (err) {
      setLocError(err instanceof Error ? err.message : "Could not read your location.");
    }
  }

  const visible = pins.filter((p) => (!category || p.category === category) && (!mineOnly || p.ownerUsername === user?.username));
  const data: MapPinData[] = visible.map((p) => ({
    id: p.id,
    lat: p.lat,
    lng: p.lng,
    title: p.title,
    subtitle: `by @${p.ownerUsername}`,
    href: `/marks/${p.id}`,
    emoji: categoryEmoji(p.category),
  }));

  return (
    <>
      <PageHeader title="Map" subtitle="Marks around the area you are looking at." />

      <div className="map-toolbar">
        <div className="field">
          <label htmlFor="map-category">Category</label>
          <select id="map-category" value={category} onChange={(e) => setCategory(e.target.value as Category | "")}>
            <option value="">All</option>
            {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
              <option key={c} value={c}>
                {categoryEmoji(c)} {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </div>
        <label className="checkbox-row" style={{ alignItems: "center", paddingBottom: 10 }}>
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />
          <span>Only my marks</span>
        </label>
        <button type="button" className="btn btn-secondary" onClick={() => void locate()}>
          📍 {position ? "Update my location" : "Use my location"}
        </button>
        <span className="muted small">{loading ? "Loading marks..." : `${data.length} mark${data.length === 1 ? "" : "s"} shown`}</span>
      </div>

      {locError ? <Notice kind="warn">{locError}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {tooWide ? <Notice kind="info">Zoom in to see marks. The map area is too large to load.</Notice> : null}

      <MapView height="min(70vh, 640px)" zoom={11} pins={data} me={position} focus={focus} onBoundsChange={onBounds} />
      <p className="muted small" style={{ marginTop: 10 }}>
        Marks whose owner chose to hide the exact location are never shown on this map.
      </p>
    </>
  );
}

// File: web/src/pages/map.page.tsx
// End of file