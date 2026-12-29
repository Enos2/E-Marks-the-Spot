/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/client-errors.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database test for website crash reports: they are grouped into one row, named "Web: ...", store only a page pattern and a scrubbed message, and keep no personal data.
 *
 * DETAILED EXPLANATION:
 *   Two crash reports of the same bug from different pages of the same kind (different mark ids) and with different personal details in the message become ONE row with a count of 2.
 *   The stored name starts with "Web: ", the route is the pattern "WEB /marks/:id", and the row contains neither the ids, nor the email address, nor the phone number, nor the search words.
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/lib/error-capture.ts (captureClientError).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { captureClientError } from "../../src/lib/error-capture";
import { RUN_DB } from "./test-helpers";

describe("website crash reports (database)", { skip: !RUN_DB }, () => {
  before(async () => {
    await query("DELETE FROM error_events WHERE name LIKE 'Web: ZtCrash%'");
  });

  after(async () => {
    await query("DELETE FROM error_events WHERE name LIKE 'Web: ZtCrash%'");
  });

  it("groups the same crash into one row and keeps no personal data", async () => {
    const idA = randomUUID();
    const idB = randomUUID();
    await captureClientError({ name: "ZtCrashError", message: "Cannot read x for jane@example.com phone 254712345678", page: `/marks/${idA}?q=my+home+address` });
    await captureClientError({ name: "ZtCrashError", message: "Cannot read x for bob@example.com phone 254799999999", page: `/marks/${idB}` });

    const rows = await query<Record<string, unknown>>("SELECT * FROM error_events WHERE name = 'Web: ZtCrashError'");
    assert.equal(rows.rowCount, 1);
    const row = rows.rows[0]!;
    assert.equal(row["occurrences"], 2);
    assert.equal(row["route"], "WEB /marks/:id");
    const text = JSON.stringify(row);
    for (const secret of [idA, idB, "jane@example.com", "bob@example.com", "254712345678", "254799999999", "home address"]) assert.ok(!text.includes(secret), `"${secret}" must not be stored`);
  });
});

// File: server/tests/db/client-errors.test.ts
// End of file