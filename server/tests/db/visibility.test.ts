/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/visibility.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests of THE rule that decides who may see a mark (canViewMarkSql) and of the rule that keeps "hide exact location" marks out of other people's map and nearby searches.
 *
 * DETAILED EXPLANATION:
 *   A temporary cast is created: an owner, a friend (they follow each other), a one-way follower, a stranger, a person the owner blocked, a person who blocked the owner, and a suspended
 *   member. The owner has a public mark, a friends-only mark, a private mark, a deleted public mark, a moderator-hidden public mark and a public mark with a hidden location.
 *   Each test asks: "can this person see that mark?" with the REAL SQL condition, including an anonymous visitor (no id). Everything is deleted at the end.
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/lib/visibility.ts, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { canViewMarkSql, locationSearchableSql } from "../../src/lib/visibility";
import { RUN_DB, befriend, block, cleanup, createMark, createUser, follow, type TestUser } from "./test-helpers";

async function canSee(viewer: string | null, markId: string): Promise<boolean> {
  const result = await query(
    `SELECT 1 FROM marks m JOIN users o ON o.id = m.owner_id WHERE m.id = $2::uuid AND ${canViewMarkSql("$1")}`,
    [viewer, markId],
  );
  return (result.rowCount ?? 0) > 0;
}

async function searchable(viewer: string | null, markId: string): Promise<boolean> {
  const result = await query(`SELECT 1 FROM marks m WHERE m.id = $2::uuid AND ${locationSearchableSql("$1")}`, [viewer, markId]);
  return (result.rowCount ?? 0) > 0;
}

describe("who may see a mark (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let owner: TestUser;
  let friend: TestUser;
  let follower: TestUser;
  let stranger: TestUser;
  let blockedByOwner: TestUser;
  let blockerOfOwner: TestUser;
  let suspended: TestUser;
  const marks: Record<string, string> = {};
  let suspendedMark = "";

  before(async () => {
    owner = await createUser("owner");
    friend = await createUser("friend");
    follower = await createUser("follower");
    stranger = await createUser("stranger");
    blockedByOwner = await createUser("blocked");
    blockerOfOwner = await createUser("blocker");
    suspended = await createUser("suspended", "suspended");
    users.push(owner, friend, follower, stranger, blockedByOwner, blockerOfOwner, suspended);

    await befriend(owner.id, friend.id);
    await follow(follower.id, owner.id);
    await befriend(owner.id, blockedByOwner.id); // they were friends, then the owner blocked them
    await block(owner.id, blockedByOwner.id);
    await befriend(owner.id, blockerOfOwner.id);
    await block(blockerOfOwner.id, owner.id);

    marks["public"] = await createMark(owner.id, { visibility: "public" });
    marks["friends"] = await createMark(owner.id, { visibility: "friends" });
    marks["private"] = await createMark(owner.id, { visibility: "private" });
    marks["deleted"] = await createMark(owner.id, { visibility: "public", deleted: true });
    marks["hiddenByModerator"] = await createMark(owner.id, { visibility: "public", moderation: "hidden" });
    marks["removedByModerator"] = await createMark(owner.id, { visibility: "public", moderation: "removed" });
    marks["hiddenLocation"] = await createMark(owner.id, { visibility: "public", hideExact: true });
    suspendedMark = await createMark(suspended.id, { visibility: "public" });
  });

  after(async () => {
    await cleanup(users);
  });

  it("lets the owner see their own marks, except deleted ones", async () => {
    for (const key of ["public", "friends", "private", "hiddenByModerator", "removedByModerator", "hiddenLocation"]) {
      // Moderated marks stay visible to the owner by the rule's first branch only when not deleted; the rule requires moderation_status = 'ok' for EVERYONE, owner included.
      const expected = !["hiddenByModerator", "removedByModerator"].includes(key);
      assert.equal(await canSee(owner.id, marks[key]!), expected, `owner and ${key}`);
    }
    assert.equal(await canSee(owner.id, marks["deleted"]!), false, "owner and a deleted mark");
  });

  it("shows a public mark to everyone, even an anonymous visitor", async () => {
    for (const viewer of [friend.id, follower.id, stranger.id, null]) {
      assert.equal(await canSee(viewer, marks["public"]!), true);
    }
  });

  it("shows a friends-only mark to friends only", async () => {
    assert.equal(await canSee(friend.id, marks["friends"]!), true);
    assert.equal(await canSee(follower.id, marks["friends"]!), false, "a one-way follower is not a friend");
    assert.equal(await canSee(stranger.id, marks["friends"]!), false);
    assert.equal(await canSee(null, marks["friends"]!), false);
  });

  it("shows a private mark to nobody but the owner", async () => {
    for (const viewer of [friend.id, follower.id, stranger.id, null]) {
      assert.equal(await canSee(viewer, marks["private"]!), false);
    }
  });

  it("hides everything between two people when either one blocked the other", async () => {
    assert.equal(await canSee(blockedByOwner.id, marks["public"]!), false, "blocked by the owner");
    assert.equal(await canSee(blockedByOwner.id, marks["friends"]!), false, "former friend, now blocked");
    assert.equal(await canSee(blockerOfOwner.id, marks["public"]!), false, "the viewer blocked the owner");
    assert.equal(await canSee(blockerOfOwner.id, marks["friends"]!), false);
  });

  it("hides deleted marks and marks hidden or removed by moderators from everyone", async () => {
    for (const key of ["deleted", "hiddenByModerator", "removedByModerator"]) {
      for (const viewer of [friend.id, stranger.id, null]) {
        assert.equal(await canSee(viewer, marks[key]!), false, `${key} for ${viewer ?? "anonymous"}`);
      }
    }
  });

  it("hides the marks of a suspended member", async () => {
    assert.equal(await canSee(stranger.id, suspendedMark), false);
    assert.equal(await canSee(null, suspendedMark), false);
  });
});

describe("hidden-location marks in map and nearby searches (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let owner: TestUser;
  let stranger: TestUser;
  let hiddenMark = "";
  let normalMark = "";

  before(async () => {
    owner = await createUser("owner");
    stranger = await createUser("stranger");
    users.push(owner, stranger);
    hiddenMark = await createMark(owner.id, { visibility: "public", hideExact: true });
    normalMark = await createMark(owner.id, { visibility: "public", hideExact: false });
  });

  after(async () => {
    await cleanup(users);
  });

  it("keeps hidden-location marks out of other people's searches", async () => {
    assert.equal(await searchable(stranger.id, hiddenMark), false);
    assert.equal(await searchable(null, hiddenMark), false);
  });

  it("lets the owner find their own hidden-location marks", async () => {
    assert.equal(await searchable(owner.id, hiddenMark), true);
  });

  it("lets everyone find normal marks", async () => {
    assert.equal(await searchable(stranger.id, normalMark), true);
    assert.equal(await searchable(null, normalMark), true);
  });
});

// File: server/tests/db/visibility.test.ts
// End of file