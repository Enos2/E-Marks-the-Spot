/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/insights-suggest.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests for creator Insights (correct counting, own actions ignored, owner-only) and search suggestions (visibility and the hidden-location place name rule).
 *
 * DETAILED EXPLANATION:
 *   INSIGHTS: an owner has a public mark. Two fans like it, one comments, one reshares, one saves it in a private collection and one follows the owner; the owner also likes and comments
 *   on their own mark (these must NOT count). Feed counters are added by hand. The overview must show exactly those numbers, a series with one entry per day, zeros for someone else,
 *   and the per-mark view must return null for another member and helpful tips for the owner (no photo, private mark).
 *   SUGGESTIONS: a public mark's tag and title are suggested to a stranger, a private mark's title is not, and the place name of a hidden-location mark is suggested to its owner only.
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/modules/insights/insights.ts, src/modules/suggest/suggest.ts, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { buildMarkInsights, buildOverview } from "../../src/modules/insights/insights";
import { suggestFor } from "../../src/modules/suggest/suggest";
import { RUN_DB, addToCollection, cleanup, createCollection, createMark, createUser, follow, type TestUser } from "./test-helpers";

describe("creator insights (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let owner: TestUser;
  let fanOne: TestUser;
  let fanTwo: TestUser;
  let publicMark = "";
  let privateMark = "";

  before(async () => {
    owner = await createUser("owner");
    fanOne = await createUser("fanone");
    fanTwo = await createUser("fantwo");
    users.push(owner, fanOne, fanTwo);

    publicMark = await createMark(owner.id, { visibility: "public", title: "Insight mark" });
    privateMark = await createMark(owner.id, { visibility: "private", title: "Private insight mark" });

    for (const fan of [fanOne, fanTwo, owner]) await query("INSERT INTO mark_likes (mark_id, user_id) VALUES ($1, $2)", [publicMark, fan.id]);
    for (const author of [fanOne, owner]) await query("INSERT INTO mark_comments (mark_id, author_id, body) VALUES ($1, $2, 'nice')", [publicMark, author.id]);
    await query("INSERT INTO mark_reshares (mark_id, user_id) VALUES ($1, $2)", [publicMark, fanOne.id]);
    const collection = await createCollection(fanOne.id, { visibility: "private" });
    await addToCollection(collection, publicMark);
    await follow(fanOne.id, owner.id);
    await query("INSERT INTO mark_feed_hourly (mark_id, hour, impressions, opens) VALUES ($1, date_trunc('hour', now()), 10, 3)", [publicMark]);
  });

  after(async () => {
    await cleanup(users);
  });

  it("counts other people's actions exactly and ignores the owner's own", async () => {
    const overview = await buildOverview(owner.id, 7);
    assert.equal(overview.series.length, 7);
    assert.deepEqual(overview.totals, { views: 10, opens: 3, likes: 2, comments: 1, reshares: 1, saves: 1, newFollowers: 1 });
    assert.equal(overview.topMarks[0]?.id, publicMark);
    assert.equal(overview.previous.views === null || typeof overview.previous.views === "number", true);
  });

  it("shows another member only their own (empty) numbers", async () => {
    const overview = await buildOverview(fanTwo.id, 7);
    assert.deepEqual(overview.totals, { views: 0, opens: 0, likes: 0, comments: 0, reshares: 0, saves: 0, newFollowers: 0 });
    assert.equal(overview.topMarks.length, 0);
  });

  it("gives per-mark insights to the owner only, with tips", async () => {
    assert.equal(await buildMarkInsights(fanOne.id, publicMark, 7), null);
    const mine = await buildMarkInsights(owner.id, publicMark, 7);
    assert.ok(mine);
    assert.equal(mine!.totals.likes, 2);
    assert.ok(mine!.tips.some((tip) => /photo/i.test(tip)), "tells the owner to add a photo");

    const privateInsights = await buildMarkInsights(owner.id, privateMark, 7);
    assert.ok(privateInsights!.tips.some((tip) => /private/i.test(tip)), "explains that private marks are not in feeds");
  });
});

describe("search suggestions (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let owner: TestUser;
  let stranger: TestUser;

  before(async () => {
    owner = await createUser("owner");
    stranger = await createUser("stranger");
    users.push(owner, stranger);
    const publicMark = await createMark(owner.id, { visibility: "public", title: "Quokkaville sunrise" });
    await query("UPDATE marks SET tags = ARRAY['quokkahike'] WHERE id = $1", [publicMark]);
    await createMark(owner.id, { visibility: "private", title: "Quokkaprivate diary" });
    await createMark(owner.id, { visibility: "public", hideExact: true, title: "Quiet morning", placeName: "Quokkaland Cove" });
  });

  after(async () => {
    await cleanup(users);
  });

  it("suggests the tag and title of a public mark to a stranger", async () => {
    const result = await suggestFor(stranger.id, "quokka");
    const texts = result.suggestions.map((s) => s.text);
    assert.ok(texts.includes("quokkahike"));
    assert.ok(texts.includes("Quokkaville sunrise"));
  });

  it("never suggests the title of a private mark to someone else", async () => {
    const forStranger = (await suggestFor(stranger.id, "quokka")).suggestions.map((s) => s.text);
    assert.ok(!forStranger.includes("Quokkaprivate diary"));
    const forOwner = (await suggestFor(owner.id, "quokka")).suggestions.map((s) => s.text);
    assert.ok(forOwner.includes("Quokkaprivate diary"));
  });

  it("suggests the place name of a hidden-location mark only to its owner", async () => {
    assert.ok(!(await suggestFor(stranger.id, "quokkaland")).suggestions.some((s) => s.type === "place"));
    assert.ok(!(await suggestFor(null, "quokkaland")).suggestions.some((s) => s.type === "place"));
    assert.ok((await suggestFor(owner.id, "quokkaland")).suggestions.some((s) => s.type === "place" && s.text === "Quokkaland Cove"));
  });
});

// File: server/tests/db/insights-suggest.test.ts
// End of file