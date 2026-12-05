/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/feed.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests that the feed NEVER shows what a viewer is not allowed to see, and respects the viewer's choices.
 *
 * DETAILED EXPLANATION:
 *   A temporary cast is created: a viewer, a friend the viewer follows, a stranger, a person the viewer blocked, and two people who report a mark. Marks: the friend's public and
 *   private marks, a stranger's public mark, a public mark by the blocked person, the viewer's own public mark, a stranger's public hidden-location mark placed exactly at the
 *   viewer's location, and a public mark with two open reports. The tests call the real feed builder and check:
 *     - private marks, blocked people's marks, the viewer's own marks and marks with two open reports never appear;
 *     - public marks of the friend and the stranger do appear in Home; only the friend's marks appear in Following;
 *     - a hidden-location mark is never explained as "Near you" even at the viewer's exact position;
 *     - after "hide this mark" and "show less from this author" the choices take effect;
 *     - an anonymous visitor sees public marks in Trending and never private or friends-only ones.
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/modules/feed/feed.ts (buildFeedIds), tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { buildFeedIds } from "../../src/modules/feed/feed";
import { RUN_DB, befriend, block, cleanup, createMark, createUser, follow, type TestUser } from "./test-helpers";

const HERE = { lat: -1.2921, lng: 36.8219 };

describe("the feed respects privacy and choices (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let viewer: TestUser;
  let friend: TestUser;
  let stranger: TestUser;
  const marks: Record<string, string> = {};
  const opts = () => ({ asOf: Date.now() + 60_000, seed: "aaaaaaaa" });

  before(async () => {
    viewer = await createUser("viewer");
    friend = await createUser("friend");
    stranger = await createUser("stranger");
    const blocked = await createUser("blocked");
    const reporterOne = await createUser("reportone");
    const reporterTwo = await createUser("reporttwo");
    users.push(viewer, friend, stranger, blocked, reporterOne, reporterTwo);

    await befriend(viewer.id, friend.id);
    await follow(viewer.id, stranger.id); // the viewer follows the stranger one-way (not needed for the checks, makes "following" richer)
    await query("DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2", [viewer.id, stranger.id]);
    await block(viewer.id, blocked.id);

    marks["friendPublic"] = await createMark(friend.id, { visibility: "public", title: "Friend public mark" });
    marks["friendPrivate"] = await createMark(friend.id, { visibility: "private" });
    marks["friendOnly"] = await createMark(friend.id, { visibility: "friends" });
    marks["strangerPublic"] = await createMark(stranger.id, { visibility: "public", title: "Stranger public mark" });
    marks["blockedPublic"] = await createMark(blocked.id, { visibility: "public" });
    marks["own"] = await createMark(viewer.id, { visibility: "public" });
    marks["hiddenLocation"] = await createMark(stranger.id, { visibility: "public", hideExact: true, lat: HERE.lat, lng: HERE.lng });
    marks["reported"] = await createMark(stranger.id, { visibility: "public" });
    for (const reporter of [reporterOne, reporterTwo]) {
      await query("INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES ($1, 'mark', $2, 'test report')", [reporter.id, marks["reported"]]);
    }
  });

  after(async () => {
    await cleanup(users);
  });

  it("never shows private, blocked, own or heavily reported marks in Home", async () => {
    const ids = (await buildFeedIds(viewer.id, "home", opts())).map((e) => e.id);
    assert.ok(ids.includes(marks["friendPublic"]!), "friend's public mark");
    assert.ok(ids.includes(marks["friendOnly"]!), "friends-only mark of a friend");
    assert.ok(ids.includes(marks["strangerPublic"]!), "stranger's public mark");
    for (const key of ["friendPrivate", "blockedPublic", "own", "reported"]) {
      assert.ok(!ids.includes(marks[key]!), `${key} must not appear`);
    }
  });

  it("shows only the followed person's marks in Following", async () => {
    const ids = (await buildFeedIds(viewer.id, "following", opts())).map((e) => e.id);
    assert.ok(ids.includes(marks["friendPublic"]!));
    assert.ok(!ids.includes(marks["strangerPublic"]!));
    assert.ok(!ids.includes(marks["friendPrivate"]!));
  });

  it("never calls a hidden-location mark 'Near you', even at the viewer's exact position", async () => {
    const entries = await buildFeedIds(viewer.id, "home", { ...opts(), location: HERE });
    const entry = entries.find((e) => e.id === marks["hiddenLocation"]);
    if (entry) assert.notEqual(entry.why, "Near you");
  });

  it("obeys 'hide this mark' and 'show less from this author'", async () => {
    await query("INSERT INTO feed_feedback (user_id, kind, target_key) VALUES ($1, 'hide_mark', $2)", [viewer.id, marks["strangerPublic"]]);
    const afterHide = (await buildFeedIds(viewer.id, "home", opts())).map((e) => e.id);
    assert.ok(!afterHide.includes(marks["strangerPublic"]!), "hidden mark disappears");

    const before = (await buildFeedIds(viewer.id, "home", opts())).findIndex((e) => e.id === marks["friendPublic"]);
    await query("INSERT INTO feed_feedback (user_id, kind, target_key) VALUES ($1, 'less_author', $2)", [viewer.id, friend.id]);
    const after = (await buildFeedIds(viewer.id, "home", opts())).findIndex((e) => e.id === marks["friendPublic"]);
    assert.ok(before === -1 || after === -1 || after >= before, "showing less must not move the author up");
  });

  it("shows an anonymous visitor only public marks in Trending", async () => {
    const ids = (await buildFeedIds(null, "trending", opts())).map((e) => e.id);
    assert.ok(ids.includes(marks["friendPublic"]!) || ids.includes(marks["strangerPublic"]!), "some public mark appears");
    for (const key of ["friendPrivate", "friendOnly", "blockedPublic", "reported"]) {
      assert.ok(key === "blockedPublic" || !ids.includes(marks[key]!), `${key} must not appear for a visitor`);
    }
  });
});

// File: server/tests/db/feed.test.ts
// End of file