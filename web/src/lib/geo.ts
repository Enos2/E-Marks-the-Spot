/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/geo.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Small map-maths helpers for the website: the distance between two points, the length of a recorded trail, and a default map centre.
 *
 * DETAILED EXPLANATION:
 *   - haversineMeters(a, b): the straight-line distance over the Earth's surface between two {lat, lng} points, in metres.
 *   - trailLength(points): the total walked distance of a list of points (sum of the distances between neighbours).
 *   - NAIROBI: the default centre of the maps before the visitor chooses or shares a location.
 *   The server uses the same maths (server/src/lib/geo.ts), so a distance shown here matches what is stored.
 *
 * AI NOTE: Latitude comes first in these helpers and in the JSON the server sends ({ lat, lng }). Leaflet also wants [lat, lng].
 *          GeoJSON from the server is the opposite ([lng, lat]); convert it where it is received.
 */

export interface LatLngLike {
  lat: number;
  lng: number;
}

export const NAIROBI: LatLngLike = { lat: -1.286389, lng: 36.817223 };

const toRad = (degrees: number): number => (degrees * Math.PI) / 180;

export function haversineMeters(a: LatLngLike, b: LatLngLike): number {
  const R = 6_371_008.8;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function trailLength(points: LatLngLike[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineMeters(points[i - 1]!, points[i]!);
  return total;
}

// File: web/src/lib/geo.ts
// End of file