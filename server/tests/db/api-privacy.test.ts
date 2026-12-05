/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/api-privacy.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   End-to-end privacy tests over real HTTP: the actual server application is started on a free local port and asked, as an anonymous visitor, for things it must not reveal.
 *
 * DETAILED EXPLANATION:
 *   - A private mark and a private collection answer 404 with the error code "not_found" (never 403, which would confirm they exist).
 *   - A public mark and a public collection answer 200.
 *   - A public mark with "hide exact location" is returned as an APPROXIMATE point: flagged approximate, 150-400 m from the real spot, without a place name, and the SAME point on every request.
 *   - A moderator-hidden collection answers 404 to the public.
 *   - An unknown address answers 404 in the standard error format.
 *   The server app is created with createApp() (no real network port other than the temporary local one) and shut down afterwards. Test members are deleted at the end.
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/app.ts, src/lib/geo.ts, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createApp } from "../../src/app";
import { haversineMeters } from "../../src/lib/geo";
import { RUN_DB, cleanup, createCollection, createMark, createUser, type TestUser } from "./test-helpers";

const EXACT = { lat: -1.2921, lng: 36.8219 };

describe("privacy over real HTTP", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let server: Server;
  let base = "";
  let privateMark = "";
  let publicMark = "";
  let hiddenLocationMark = "";
  let publicCollection = "";
  let privateCollection = "";
  let moderatedCollection = "";

  before(async () => {
    const owner = await createUser("owner");
    users.push(owner);
    privateMark = await createMark(owner.id, { visibility: "private", title: "Private mark" });
    publicMark = await createMark(owner.id, { visibility: "public", title: "Public mark" });
    hiddenLocationMark = await createMark(owner.id, { visibility: "public", hideExact: true, title: "Hidden spot", lat: EXACT.lat, lng: EXACT.lng });
    publicCollection = await createCollection(owner.id, { visibility: "public", title: "Public list" });
    privateCollection = await createCollection(owner.id, { visibility: "private", title: "Private list" });
    moderatedCollection = await createCollection(owner.id, { visibility: "public", moderation: "hidden", title: "Hidden list" });

    server = createApp().listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanup(users);
  });

  async function get(path: string): Promise<{ status: number; body: any }> {
    const response = await fetch(`${base}${path}`);
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  it("answers 404 (not 403) for a private mark", async () => {
    const result = await get(`/api/v1/marks/${privateMark}`);
    assert.equal(result.status, 404);
    assert.equal(result.body.error.code, "not_found");
  });

  it("shows a public mark", async () => {
    const result = await get(`/api/v1/marks/${publicMark}`);
    assert.equal(result.status, 200);
    assert.equal(result.body.mark.id, publicMark);
  });

  it("shows only an approximate, stable point for a hidden-location mark", async () => {
    const first = await get(`/api/v1/marks/${hiddenLocationMark}`);
    const second = await get(`/api/v1/marks/${hiddenLocationMark}`);
    assert.equal(first.status, 200);
    const location = first.body.mark.location as { lat: number; lng: number; approximate: boolean };
    assert.equal(location.approximate, true);
    const meters = haversineMeters(EXACT, location);
    assert.ok(meters >= 148 && meters <= 402, `shifted ${Math.round(meters)} m`);
    assert.deepEqual(second.body.mark.location, location, "the shifted point must be the same every time");
    assert.equal(first.body.mark.placeName, null);
  });

  it("answers 404 for a private collection and for a moderator-hidden one", async () => {
    for (const id of [privateCollection, moderatedCollection]) {
      const result = await get(`/api/v1/collections/${id}`);
      assert.equal(result.status, 404, `collection ${id}`);
      assert.equal(result.body.error.code, "not_found");
      const marks = await get(`/api/v1/collections/${id}/marks`);
      assert.equal(marks.status, 404, `marks of collection ${id}`);
    }
  });

  it("shows a public collection", async () => {
    const result = await get(`/api/v1/collections/${publicCollection}`);
    assert.equal(result.status, 200);
    assert.equal(result.body.collection.title, "Public list");
  });

  it("does not let a visitor use the moderators' tools or the member-only routes", async () => {
    assert.equal((await get("/api/v1/collections/admin")).status, 401);
    assert.equal((await get("/api/v1/collections/mine")).status, 401);
    assert.equal((await get("/api/v1/collections/export")).status, 401);
  });

  it("answers an unknown address with the standard 404", async () => {
    const result = await get("/api/v1/does-not-exist");
    assert.equal(result.status, 404);
    assert.equal(result.body.error.code, "not_found");
  });
});

// File: server/tests/db/api-privacy.test.ts
// End of file