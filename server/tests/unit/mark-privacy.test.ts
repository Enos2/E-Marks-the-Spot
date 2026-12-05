/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/mark-privacy.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Unit tests (no database) for the code that turns a stored mark into what a viewer is shown, focusing on "hide exact location".
 *
 * DETAILED EXPLANATION:
 *   serializeMark() is the last step before a mark leaves the server. These tests give it a made-up mark and check, for a STRANGER and for the OWNER:
 *     - a hidden-location mark is shown to a stranger at a shifted point (150-400 m away), flagged "approximate", with no place name, no GPS accuracy and no footstep trail;
 *     - the shifted point is the same every time;
 *     - the owner always sees the real point, the place name and the trail;
 *     - a normal public mark is shown exactly, and its trail is available when the owner shared it.
 *   If a future change makes any of these fail, a location could be leaking.
 *
 * CONNECTS TO: src/lib/mark-view.ts (serializeMark), src/lib/geo.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { haversineMeters } from "../../src/lib/geo";
import { serializeMark } from "../../src/lib/mark-view";

const EXACT = { lat: -1.2921, lng: 36.8219 };

function fakeRow(overrides: Record<string, unknown> = {}): Parameters<typeof serializeMark>[0] {
  return {
    id: randomUUID(),
    owner_id: randomUUID(),
    owner_username: "owner",
    owner_display_name: "Owner",
    owner_avatar_url: null,
    title: "Secret cove",
    description: "A quiet place",
    lat: EXACT.lat,
    lng: EXACT.lng,
    accuracy_m: 5,
    place_name: "Real Place Name",
    category: "nature",
    transport_mode: "walking",
    visibility: "public",
    hide_exact_location: true,
    visited_at: new Date(),
    like_count: 0,
    comment_count: 0,
    reshare_count: 0,
    tags: [],
    share_trail: true,
    trail_distance_m: 1200,
    trail_duration_s: 600,
    has_trail: true,
    created_at: new Date(),
    updated_at: new Date(),
    cursor_t: "2026-01-01 00:00:00+00",
    liked_by_me: false,
    ...overrides,
  } as unknown as Parameters<typeof serializeMark>[0];
}

describe("a mark with 'hide exact location'", () => {
  it("shows a stranger only an approximate area", () => {
    const row = fakeRow();
    const view = serializeMark(row, randomUUID());
    assert.equal(view.location.approximate, true);
    const meters = haversineMeters(EXACT, view.location);
    assert.ok(meters >= 148 && meters <= 402, `shifted ${Math.round(meters)} m`);
    assert.equal(view.placeName, null);
    assert.equal(view.accuracyM, null);
    assert.equal(view.trail.available, false);
    assert.equal(view.trail.distanceM, null);
    assert.equal(view.isMine, false);
  });

  it("shows an anonymous visitor the same protection", () => {
    const view = serializeMark(fakeRow(), null);
    assert.equal(view.location.approximate, true);
    assert.equal(view.trail.available, false);
  });

  it("uses the same shifted point every time", () => {
    const row = fakeRow();
    const a = serializeMark(row, randomUUID());
    const b = serializeMark(row, randomUUID());
    assert.deepEqual(a.location, b.location);
  });

  it("shows the owner the real point, place name and trail", () => {
    const row = fakeRow();
    const view = serializeMark(row, row.owner_id);
    assert.equal(view.isMine, true);
    assert.equal(view.location.approximate, false);
    assert.equal(view.location.lat, EXACT.lat);
    assert.equal(view.location.lng, EXACT.lng);
    assert.equal(view.placeName, "Real Place Name");
    assert.equal(view.trail.available, true);
  });
});

describe("a normal public mark", () => {
  it("is shown exactly to a stranger, with the trail when it was shared", () => {
    const view = serializeMark(fakeRow({ hide_exact_location: false }), randomUUID());
    assert.equal(view.location.approximate, false);
    assert.equal(view.location.lat, EXACT.lat);
    assert.equal(view.placeName, "Real Place Name");
    assert.equal(view.trail.available, true);
  });

  it("keeps the trail private when the owner did not share it", () => {
    const view = serializeMark(fakeRow({ hide_exact_location: false, share_trail: false }), randomUUID());
    assert.equal(view.trail.available, false);
  });
});

// File: server/tests/unit/mark-privacy.test.ts
// End of file