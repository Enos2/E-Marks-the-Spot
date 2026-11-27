/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/geo.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Everything about maps and coordinates that more than one server module needs: validated coordinate shapes (zod),
 *   distance maths, footstep-trail processing, PostGIS text builders, and the "stable fuzz" that hides a private location.
 *
 * DETAILED EXPLANATION:
 *   SCHEMAS (zod): coordinateSchema {lat,lng,accuracy?}, trailSchema (2-5000 points, each {lat,lng,t?} where t is a time in
 *   milliseconds), nearbyPoint/bbox query schemas. Query-string values arrive as text, so those use z.coerce.number().
 *   MATHS: haversineMeters (distance between two points), trailLengthMeters, trailDurationSeconds.
 *   simplifyTrail(): the Douglas-Peucker algorithm. A walking trail recorded every second has thousands of points; this
 *   removes points that do not change the shape by more than `toleranceM` metres, so the database stays small and maps stay fast.
 *   POSTGIS TEXT: toPointWkt / toLineStringWkt build "POINT(lng lat)" / "LINESTRING(...)" text from VALIDATED numbers only.
 *   They are always passed to SQL as parameters (ST_GeogFromText($1)), never pasted into the SQL string.
 *   stableFuzz(): moves a location by a FIXED 150-400 metres in a direction derived from an HMAC of the mark id and the server
 *   secret. "Stable" matters: a random offset on every request could be averaged out by an attacker to find the real spot; a
 *   fixed offset cannot be removed without the secret.
 *
 * USED BY: marks, hunts, help, recommendations modules and lib/mark-view.ts.
 *
 * AI NOTE: Longitude comes FIRST in PostGIS (ST_MakePoint(lng, lat)) but latitude comes first in our JSON ({lat, lng}).
 *          Never use fuzzCoordinates() from security-core.ts to DISPLAY a location (it is random per call); use stableFuzz().
 */
import crypto from "node:crypto";
import { z } from "zod";
import { env } from "../config/config";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface TrailPoint extends LatLng {
  t?: number | undefined;
}

/* ---------------------------- schemas ---------------------------- */

export const latSchema = z.number().min(-90).max(90);
export const lngSchema = z.number().min(-180).max(180);

export const coordinateSchema = z
  .object({ lat: latSchema, lng: lngSchema, accuracy: z.number().min(0).max(100_000).optional() })
  .strict();

export const trailPointSchema = z.object({ lat: latSchema, lng: lngSchema, t: z.number().int().min(0).optional() }).strict();
export const trailSchema = z.array(trailPointSchema).min(2).max(5000);

/** Query-string version of a point plus a search radius in metres. */
export const nearbyPointQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radius: z.coerce.number().min(50).max(50_000).default(2_000),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** Map rectangle. Limited in size so one request cannot scan the whole planet. */
export const bboxQuerySchema = z
  .object({
    minLat: z.coerce.number().min(-90).max(90),
    minLng: z.coerce.number().min(-180).max(180),
    maxLat: z.coerce.number().min(-90).max(90),
    maxLng: z.coerce.number().min(-180).max(180),
    limit: z.coerce.number().int().min(1).max(300).default(200),
  })
  .refine(
    (b) => b.maxLat > b.minLat && b.maxLng > b.minLng && b.maxLat - b.minLat <= 10 && b.maxLng - b.minLng <= 10,
    "The map area is invalid or too large.",
  );

/* ---------------------------- maths ---------------------------- */

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (degrees: number): number => (degrees * Math.PI) / 180;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function trailLengthMeters(points: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineMeters(points[i - 1]!, points[i]!);
  return total;
}

/** Duration from the earliest to the latest timestamp (milliseconds in, seconds out), or null if times are missing. */
export function trailDurationSeconds(points: TrailPoint[]): number | null {
  let min = Infinity;
  let max = -Infinity;
  let count = 0;
  for (const p of points) {
    if (typeof p.t === "number") {
      count++;
      if (p.t < min) min = p.t;
      if (p.t > max) max = p.t;
    }
  }
  return count < 2 ? null : Math.max(0, Math.round((max - min) / 1000));
}

/** Douglas-Peucker simplification (iterative, so a long trail cannot overflow the call stack). */
export function simplifyTrail<T extends LatLng>(points: T[], toleranceM = 3): T[] {
  if (points.length <= 2) return points;

  const lat0 = points[0]!.lat;
  const lng0 = points[0]!.lng;
  const kx = 111_320 * Math.cos(toRad(lat0));
  const ky = 110_540;
  const xy = points.map((p) => ({ x: (p.lng - lng0) * kx, y: (p.lat - lat0) * ky }));

  const distanceToSegment = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  };

  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: Array<[number, number]> = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDistance = -1;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const d = distanceToSegment(xy[i]!, xy[start]!, xy[end]!);
      if (d > maxDistance) {
        maxDistance = d;
        index = i;
      }
    }
    if (index !== -1 && maxDistance > toleranceM) {
      keep[index] = true;
      stack.push([start, index], [index, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/* ---------------------------- PostGIS text ---------------------------- */

const fmt = (n: number): string => n.toFixed(7);

/** "POINT(lng lat)" for ST_GeogFromText($n). Only pass numbers that already passed zod validation. */
export function toPointWkt(point: LatLng): string {
  return `POINT(${fmt(point.lng)} ${fmt(point.lat)})`;
}

/** "LINESTRING(lng lat, ...)" for ST_GeogFromText($n). Needs at least 2 points. */
export function toLineStringWkt(points: LatLng[]): string {
  if (points.length < 2) throw new Error("A trail needs at least 2 points");
  return `LINESTRING(${points.map((p) => `${fmt(p.lng)} ${fmt(p.lat)}`).join(", ")})`;
}

/* ---------------------------- privacy ---------------------------- */

export const roundCoord = (n: number): number => Math.round(n * 1e5) / 1e5;

/**
 * Shifts a location by a FIXED distance (minM..maxM) in a FIXED direction derived from HMAC(secret, seedId).
 * The same seedId always gives the same result, so repeated requests reveal nothing extra.
 */
export function stableFuzz(lat: number, lng: number, seedId: string, minM = 150, maxM = 400): LatLng {
  const digest = crypto
    .createHmac("sha256", Buffer.from(env.FIELD_ENCRYPTION_KEY, "hex"))
    .update(`fuzz:${seedId}`)
    .digest();
  const angle = (digest.readUInt32BE(0) / 0x1_0000_0000) * 2 * Math.PI;
  const distance = minM + Math.sqrt(digest.readUInt32BE(4) / 0x1_0000_0000) * (maxM - minM);
  const metersPerDegreeLng = 111_320 * Math.max(Math.cos(toRad(lat)), 0.01);
  return {
    lat: Math.max(-90, Math.min(90, lat + (distance * Math.sin(angle)) / 110_540)),
    lng: Math.max(-180, Math.min(180, lng + (distance * Math.cos(angle)) / metersPerDegreeLng)),
  };
}

// File: server/src/lib/geo.ts
// End of file