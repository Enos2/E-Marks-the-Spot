/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/geo-and-pagination.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Unit tests (no database) for the distance and trail maths, the fixed-offset location fuzzing used for hidden locations, and the page cursors used by every list.
 *
 * DETAILED EXPLANATION:
 *   - DISTANCE: Nairobi to Mombasa is about 440 km; the same point is 0 m; trail length adds the legs.
 *   - TRAIL SIMPLIFYING: points on a straight line collapse to the two ends, a corner is kept.
 *   - stableFuzz: the SAME mark always gets the SAME shifted point (so repeated requests reveal nothing extra), the shift is between 150 and 400 metres, and different marks are shifted
 *     differently. This is what keeps a hidden location hidden.
 *   - CURSORS: encode/decode round trip, malformed cursors answer HTTP 400, and a page is cut at the limit with a "next" cursor only when more rows exist.
 *
 * CONNECTS TO: src/lib/geo.ts, src/lib/pagination.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { haversineMeters, simplifyTrail, stableFuzz, trailLengthMeters } from "../../src/lib/geo";
import { HttpError } from "../../src/middleware/security-middleware";
import { buildPage, decodeCursor, encodeCursor } from "../../src/lib/pagination";

const NAIROBI = { lat: -1.2921, lng: 36.8219 };
const MOMBASA = { lat: -4.0435, lng: 39.6682 };

describe("distance and trails", () => {
  it("measures Nairobi to Mombasa as roughly 440 km", () => {
    const meters = haversineMeters(NAIROBI, MOMBASA);
    assert.ok(meters > 430_000 && meters < 450_000, `got ${Math.round(meters)} m`);
  });

  it("is zero for the same point", () => {
    assert.equal(haversineMeters(NAIROBI, NAIROBI), 0);
  });

  it("adds the legs of a trail", () => {
    const a = { lat: 0, lng: 0 };
    const b = { lat: 0, lng: 0.001 };
    const c = { lat: 0.001, lng: 0.001 };
    const expected = haversineMeters(a, b) + haversineMeters(b, c);
    assert.ok(Math.abs(trailLengthMeters([a, b, c]) - expected) < 0.001);
  });

  it("collapses a straight line to its two ends and keeps a corner", () => {
    const line = [0, 0.0001, 0.0002, 0.0003, 0.0004].map((lng) => ({ lat: 0, lng }));
    assert.equal(simplifyTrail(line, 3).length, 2);

    const corner = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.01 },
      { lat: 0.01, lng: 0.01 },
    ];
    assert.equal(simplifyTrail(corner, 3).length, 3);
  });
});

describe("stableFuzz (hidden locations)", () => {
  it("gives the same shifted point for the same mark every time", () => {
    const id = randomUUID();
    assert.deepEqual(stableFuzz(NAIROBI.lat, NAIROBI.lng, id), stableFuzz(NAIROBI.lat, NAIROBI.lng, id));
  });

  it("shifts by 150 to 400 metres", () => {
    for (let i = 0; i < 80; i++) {
      const moved = stableFuzz(NAIROBI.lat, NAIROBI.lng, randomUUID());
      const meters = haversineMeters(NAIROBI, moved);
      assert.ok(meters >= 148 && meters <= 402, `shifted ${Math.round(meters)} m`);
    }
  });

  it("shifts different marks differently", () => {
    const a = stableFuzz(NAIROBI.lat, NAIROBI.lng, randomUUID());
    const b = stableFuzz(NAIROBI.lat, NAIROBI.lng, randomUUID());
    assert.notDeepEqual(a, b);
  });
});

describe("page cursors", () => {
  it("round-trips", () => {
    const cursor = { t: "2026-01-02 03:04:05.123456+00", id: randomUUID() };
    assert.deepEqual(decodeCursor(encodeCursor(cursor)), cursor);
  });

  it("treats no cursor as the first page", () => {
    assert.equal(decodeCursor(undefined), null);
  });

  it("answers 400 for a malformed cursor", () => {
    const bad = [
      "!!!",
      Buffer.from("not json").toString("base64url"),
      Buffer.from(JSON.stringify({ t: "yesterday", id: randomUUID() })).toString("base64url"),
      Buffer.from(JSON.stringify({ t: "2026-01-02 03:04:05+00", id: "nope" })).toString("base64url"),
    ];
    for (const raw of bad) {
      assert.throws(
        () => decodeCursor(raw),
        (err: unknown) => err instanceof HttpError && err.status === 400,
        `cursor ${raw} should be refused`,
      );
    }
  });

  it("cuts a page at the limit and gives a cursor only when more rows exist", () => {
    const rows = Array.from({ length: 4 }, (_, i) => ({ id: randomUUID(), cursor_t: `2026-01-0${i + 1} 00:00:00+00` }));
    const more = buildPage(rows, 3);
    assert.equal(more.items.length, 3);
    assert.ok(more.nextCursor);
    const last = more.items[2]!;
    assert.deepEqual(decodeCursor(more.nextCursor!), { t: last.cursor_t, id: last.id });

    const exact = buildPage(rows.slice(0, 3), 3);
    assert.equal(exact.items.length, 3);
    assert.equal(exact.nextCursor, null);
  });
});

// File: server/tests/unit/geo-and-pagination.test.ts
// End of file