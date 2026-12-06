/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/feed-signals.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests of E-Rank v2: the anonymous impression counters and the privacy of ranked search.
 *
 * DETAILED EXPLANATION:
 *   IMPRESSIONS: after a viewer "sees" and "opens" marks, the hourly counters rise for a visible mark of someone else, and do NOT rise for the viewer's own mark, for a private mark of
 *   someone else, or for a mark that does not exist. No user id is stored in the counters table (the table has no such column).
 *   SEARCH PRIVACY: a stranger finds a public mark by its title; a private mark with the same words is never found; the PLACE NAME of a hidden-location mark can NOT be used to find it
 *   (otherwise searching a place name would reveal where a hidden mark is), but its owner can find it; searching works for the owner's own private marks.
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/modules/feed/feed.ts (recordFeedEvents, searchMarkIds), tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { recordFeedEvents, searchMarkIds } from "../../src/modules/feed/feed";
import { RUN_DB, cleanup, createMark, createUser, type TestUser } from "./test-helpers";

describe("impression counters (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let viewer: TestUser;
  let owner: TestUser;
  let publicMark = "";
  let ownMark = "";
  let privateMark = "";

  before(async () => {
    viewer = await createUser("viewer");
    owner = await createUser("owner");
    users.push(viewer, owner);
    publicMark = await createMark(owner.id, { visibility: "public" });
    privateMark = await createMark(owner.id, { visibility: "private" });
    ownMark = await createMark(viewer.id, { visibility: "public" });
  });

  after(async () => {
    await cleanup(users);
  });

  async function counters(markId: string): Promise<{ impressions: number; opens: number }> {
    const result = await query<{ impressions: number; opens: number }>(
      "SELECT COALESCE(sum(impressions), 0)::int AS impressions, COALESCE(sum(opens), 0)::int AS opens FROM mark_feed_hourly WHERE mark_id = $1",
      [markId],
    );
    return result.rows[0]!;
  }

  it("counts a visible mark of someone else, and nothing else", async () => {
    await recordFeedEvents(viewer.id, [publicMark, ownMark, privateMark, randomUUID()], [publicMark, privateMark]);
    assert.deepEqual(await counters(publicMark), { impressions: 1, opens: 1 });
    assert.deepEqual(await counters(ownMark), { impressions: 0, opens: 0 }, "own marks are not counted");
    assert.deepEqual(await counters(privateMark), { impressions: 0, opens: 0 }, "private marks of others are not counted");
  });

  it("keeps no user id in the counters table", async () => {
    const columns = await query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name = 'mark_feed_hourly'");
    const names = columns.rows.map((c) => c.column_name).sort();
    assert.deepEqual(names, ["hour", "impressions", "mark_id", "opens"]);
  });
});

describe("ranked search privacy (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let owner: TestUser;
  let stranger: TestUser;
  const marks: Record<string, string> = {};
  const opts = () => ({ asOf: Date.now() + 60_000 });

  before(async () => {
    owner = await createUser("owner");
    stranger = await createUser("stranger");
    users.push(owner, stranger);
    marks["publicTitle"] = await createMark(owner.id, { visibility: "public", title: "Zebra picnic spot" });
    marks["privateTitle"] = await createMark(owner.id, { visibility: "private", title: "Zebra private spot" });
    marks["hiddenPlace"] = await createMark(owner.id, { visibility: "public", hideExact: true, title: "A quiet morning", placeName: "Qwertyland Cove" });
  });

  after(async () => {
    await cleanup(users);
  });

  it("finds a public mark by its title and never a private one", async () => {
    const ids = await searchMarkIds(stranger.id, "zebra", opts());
    assert.ok(ids.includes(marks["publicTitle"]!));
    assert.ok(!ids.includes(marks["privateTitle"]!));
    const anonymous = await searchMarkIds(null, "zebra", opts());
    assert.ok(anonymous.includes(marks["publicTitle"]!));
    assert.ok(!anonymous.includes(marks["privateTitle"]!));
  });

  it("lets the owner find their own private marks", async () => {
    const ids = await searchMarkIds(owner.id, "zebra", opts());
    assert.ok(ids.includes(marks["privateTitle"]!));
  });

  it("does not let anyone but the owner find a hidden-location mark by its place name", async () => {
    assert.ok(!(await searchMarkIds(stranger.id, "qwertyland", opts())).includes(marks["hiddenPlace"]!), "stranger");
    assert.ok(!(await searchMarkIds(null, "qwertyland", opts())).includes(marks["hiddenPlace"]!), "anonymous visitor");
    assert.ok((await searchMarkIds(owner.id, "qwertyland", opts())).includes(marks["hiddenPlace"]!), "owner");
  });

  it("refuses a query without usable words", async () => {
    await assert.rejects(() => searchMarkIds(stranger.id, "!!", opts()));
  });
});

// File: server/tests/db/feed-signals.test.ts
// End of file