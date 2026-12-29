/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/page-pattern.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Unit tests (no database) for the page pattern: crash reports must never keep ids, names, tokens or search words from a page address.
 *
 * DETAILED EXPLANATION:
 *   Ids, names after /u/ and /places/, long random pieces become :id, :name and :token; the query and the hash are removed; ordinary pages stay readable; the result is bounded in length;
 *   and a name, an id or a query word never survives.
 *
 * CONNECTS TO: src/lib/page-pattern.ts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizePage } from "../../src/lib/page-pattern";

describe("normalizePage", () => {
  it("replaces ids, names and tokens, and drops the query and hash", () => {
    assert.equal(normalizePage("/marks/123e4567-e89b-12d3-a456-426614174000"), "/marks/:id");
    assert.equal(normalizePage("/u/amina"), "/u/:name");
    assert.equal(normalizePage("/places/lake-cafe-ab12cd"), "/places/:name");
    assert.equal(normalizePage("/unsubscribe?token=ABCDEFGHIJKLMNOPQRSTUVWXYZ123456"), "/unsubscribe");
    assert.equal(normalizePage("/hunts/98765/play#top"), "/hunts/:id/play");
    assert.equal(normalizePage("/explore?tab=search&q=secret+place"), "/explore");
    assert.equal(normalizePage("/verify-email/ABCDEFGHIJKLMNOPQRSTUVWXYZ123456"), "/verify-email/:token");
  });

  it("keeps ordinary pages, handles the home page and odd input, and bounds the length", () => {
    assert.equal(normalizePage("/settings/notifications"), "/settings/notifications");
    assert.equal(normalizePage("/"), "/");
    assert.equal(normalizePage(""), "/");
    assert.ok(normalizePage("/" + "a/".repeat(50)).split("/").length <= 10);
    assert.ok(normalizePage("/x".repeat(300)).length <= 340);
  });

  it("never lets a name, id or query text through", () => {
    for (const page of ["/u/jane.doe", "/marks/1234567", "/explore?q=my+home+address"]) assert.ok(!/jane|1234567|home/.test(normalizePage(page)), page);
  });
});

// File: server/tests/unit/page-pattern.test.ts
// End of file