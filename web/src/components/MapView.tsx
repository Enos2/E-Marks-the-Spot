/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/MapView.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The one interactive map component of the website (built on Leaflet with OpenStreetMap tiles). It is used to pick a place when creating a
 *   mark, to show where a mark is, to draw a footstep trail, to show many marks as pins, and to power the full map and Explore pages.
 *
 * DETAILED EXPLANATION:
 *   WHAT IT CAN SHOW (all optional, combine as needed)
 *     pins       a list of marks as emoji pins; clicking a pin opens a small popup with a link to the mark
 *     trail      a footstep trail as a blue line
 *     circle     a translucent circle: used for "approximate area" when an owner hid the exact location (the exact spot is NEVER drawn)
 *     me         a blue dot for the visitor's own position
 *     picker     lets the visitor choose a point: click the map or drag the pin; reports every change through picker.onChange
 *   BEHAVIOUR
 *     fit        zoom the map so all pins/trail points are visible (done again only when the set of points changes)
 *     focus      fly to a point when `focus.nonce` changes (for a "use my location" button)
 *     onBoundsChange   called (after the map stops moving for 350 ms) with the visible rectangle and the zoom level: used to load marks for the area
 *   NOTES
 *     - Pins are drawn with Leaflet "div icons" containing an emoji from our own fixed list, so there are no image files to load or break.
 *     - OpenStreetMap tiles are fine for development and light use. For a busy production site use a paid or self-hosted tile service and
 *       change the TileLayer url below (the credit line must stay).
 *     - Browsers only allow GPS on https:// pages or on localhost.
 *
 * CONNECTS TO: leaflet, react-leaflet, lib/geo.ts, styles/marks.css.
 *
 * AI NOTE: Never put user-written text into divIcon html (it is not escaped). Popups use React elements, which are safe.
 */
import { useCallback, useEffect, useRef } from "react";
import * as L from "leaflet";
import { Circle, CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import { Link } from "react-router-dom";
import "leaflet/dist/leaflet.css";
import "../styles/marks.css";
import { NAIROBI, type LatLngLike } from "../lib/geo";

export interface MapPinData {
  id: string;
  lat: number;
  lng: number;
  title: string;
  subtitle?: string;
  href?: string;
  emoji?: string;
}

export interface MapBounds {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
  zoom: number;
}

interface MapViewProps {
  height?: number | string;
  center?: LatLngLike;
  zoom?: number;
  pins?: MapPinData[];
  trail?: Array<[number, number]> | null;
  circle?: { lat: number; lng: number; radiusM: number } | null;
  me?: LatLngLike | null;
  picker?: { value: LatLngLike | null; onChange: (point: LatLngLike) => void };
  fit?: boolean;
  focus?: { lat: number; lng: number; zoom?: number; nonce: number } | null;
  onBoundsChange?: (bounds: MapBounds) => void;
}

function emojiIcon(emoji: string): L.DivIcon {
  return L.divIcon({
    className: "emoji-pin",
    html: `<span>${emoji}</span>`,
    iconSize: [34, 34],
    iconAnchor: [17, 32],
    popupAnchor: [0, -28],
  });
}

function FitBounds({ points, enabled }: { points: Array<[number, number]>; enabled: boolean }) {
  const map = useMap();
  const key = `${points.length}:${points[0]?.join(",") ?? ""}:${points[points.length - 1]?.join(",") ?? ""}`;
  useEffect(() => {
    if (!enabled || points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0]!, Math.max(map.getZoom(), 14));
      return;
    }
    map.fitBounds(L.latLngBounds(points), { padding: [30, 30], maxZoom: 16 });
    // Re-fit only when the set of points really changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, map]);
  return null;
}

function Focus({ focus }: { focus: NonNullable<MapViewProps["focus"]> | null | undefined }) {
  const map = useMap();
  useEffect(() => {
    if (focus) map.flyTo([focus.lat, focus.lng], focus.zoom ?? 15);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce, map]);
  return null;
}

function ClickPicker({ onPick }: { onPick: (point: LatLngLike) => void }) {
  useMapEvents({
    click(event) {
      onPick({ lat: event.latlng.lat, lng: event.latlng.lng });
    },
  });
  return null;
}

function BoundsReporter({ onChange }: { onChange: (bounds: MapBounds) => void }) {
  const map = useMap();
  const timer = useRef<number | null>(null);
  const callback = useRef(onChange);
  useEffect(() => {
    callback.current = onChange;
  }, [onChange]);

  const report = useCallback(() => {
    const b = map.getBounds();
    callback.current({ minLat: b.getSouth(), minLng: b.getWest(), maxLat: b.getNorth(), maxLng: b.getEast(), zoom: map.getZoom() });
  }, [map]);

  useMapEvents({
    moveend() {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(report, 350);
    },
  });

  useEffect(() => {
    report();
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [report]);
  return null;
}

export default function MapView({
  height = 320,
  center,
  zoom = 12,
  pins = [],
  trail,
  circle,
  me,
  picker,
  fit = false,
  focus,
  onBoundsChange,
}: MapViewProps) {
  const start = center ?? picker?.value ?? NAIROBI;
  const fitPoints: Array<[number, number]> = [
    ...pins.map((p): [number, number] => [p.lat, p.lng]),
    ...(trail ?? []),
    ...(circle ? ([[circle.lat, circle.lng]] as Array<[number, number]>) : []),
  ];

  return (
    <div className="map-box" style={{ height }}>
      <MapContainer center={[start.lat, start.lng] as [number, number]} zoom={zoom} scrollWheelZoom style={{ height: "100%", width: "100%" }}>
        <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} />

        {pins.map((pin) => (
          <Marker key={pin.id} position={[pin.lat, pin.lng]} icon={emojiIcon(pin.emoji ?? "📍")}>
            <Popup>
              <strong>{pin.title}</strong>
              {pin.subtitle ? <div className="muted small">{pin.subtitle}</div> : null}
              {pin.href ? (
                <div>
                  <Link to={pin.href}>Open</Link>
                </div>
              ) : null}
            </Popup>
          </Marker>
        ))}

        {picker?.value ? (
          <Marker
            position={[picker.value.lat, picker.value.lng]}
            icon={emojiIcon("📍")}
            draggable
            eventHandlers={{
              dragend(event) {
                const point = (event.target as L.Marker).getLatLng();
                picker.onChange({ lat: point.lat, lng: point.lng });
              },
            }}
          />
        ) : null}

        {trail && trail.length > 1 ? <Polyline positions={trail} pathOptions={{ color: "#2563eb", weight: 4 }} /> : null}
        {circle ? <Circle center={[circle.lat, circle.lng]} radius={circle.radiusM} pathOptions={{ color: "#0f766e", fillOpacity: 0.15 }} /> : null}
        {me ? <CircleMarker center={[me.lat, me.lng]} radius={8} pathOptions={{ color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 }} /> : null}

        <FitBounds points={fitPoints} enabled={fit} />
        <Focus focus={focus} />
        {picker ? <ClickPicker onPick={picker.onChange} /> : null}
        {onBoundsChange ? <BoundsReporter onChange={onBoundsChange} /> : null}
      </MapContainer>
    </div>
  );
}

// File: web/src/components/MapView.tsx
// End of file