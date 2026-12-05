/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/collections.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests of the rule that decides who may see a COLLECTION (canViewCollectionSql), including moderation, and of the guarantee that a private mark never shows inside a public collection.
 *
 * DETAILED EXPLANATION:
 *   A temporary cast is created: an owner, a friend, a stranger and a blocked person. The owner has collections that are public, friends-only, private and public-but-hidden-by-a-moderator,
 *   plus a collection that holds one public mark and one private mark. The tests check, with the REAL SQL conditions:
 *     - visibility by level (public / friends / private) for each kind of viewer, including anonymous visitors;
 *     - a blocked person sees nothing;
 *     - a moderator-hidden collection disappears for everyone except its owner;
 *     - the marks of a public collection are filtered mark by mark: the stranger sees the public mark and NOT the private one, while the owner sees both.
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/modules/collections/collections.ts (canViewCollectionSql), src/lib/visibility.ts, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { canViewMarkSql } from "../../src/lib/visibility";
import { canViewCollectionSql } from "../../src/modules/collections/collections";
import { RUN_DB, addToCollection, befriend, block, cleanup, createCollection, createMark, createUser, type TestUser } from "./test-helpers";

async function canSeeCollection(viewer: string | null, collectionId: string): Promise<boolean> {
  const result = await query(
    `SELECT 1 FROM collections c JOIN users co ON co.id = c.owner_id WHERE c.id = $2::uuid AND ${canViewCollectionSql("$1")}`,
    [viewer, collectionId],
  );
  return (result.rowCount ?? 0) > 0;
}

/** The same query the route uses to list the marks inside a collection. */
async function visibleMarkIds(viewer: string | null, collectionId: string): Promise<string[]> {
  const result = await query<{ id: string }>(
    `SELECT m.id FROM collection_marks cm JOIN marks m ON m.id = cm.mark_id JOIN users o ON o.id = m.owner_id
      WHERE cm.collection_id = $2::uuid AND ${canViewMarkSql("$1")}`,
    [viewer, collectionId],
  );
  return result.rows.map((row) => row.id);
}

describe("who may see a collection (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let owner: TestUser;
  let friend: TestUser;
  let stranger: TestUser;
  let blocked: TestUser;
  const collections: Record<string, string> = {};
  let publicMark = "";
  let privateMark = "";

  before(async () => {
    owner = await createUser("owner");
    friend = await createUser("friend");
    stranger = await createUser("stranger");
    blocked = await createUser("blocked");
    users.push(owner, friend, stranger, blocked);

    await befriend(owner.id, friend.id);
    await block(owner.id, blocked.id);

    collections["public"] = await createCollection(owner.id, { visibility: "public" });
    collections["friends"] = await createCollection(owner.id, { visibility: "friends" });
    collections["private"] = await createCollection(owner.id, { visibility: "private" });
    collections["hidden"] = await createCollection(owner.id, { visibility: "public", moderation: "hidden" });
    collections["removed"] = await createCollection(owner.id, { visibility: "public", moderation: "removed" });

    publicMark = await createMark(owner.id, { visibility: "public" });
    privateMark = await createMark(owner.id, { visibility: "private" });
    await addToCollection(collections["public"]!, publicMark);
    await addToCollection(collections["public"]!, privateMark);
  });

  after(async () => {
    await cleanup(users);
  });

  it("shows a public collection to everyone except the blocked person", async () => {
    for (const viewer of [owner.id, friend.id, stranger.id, null]) {
      assert.equal(await canSeeCollection(viewer, collections["public"]!), true);
    }
    assert.equal(await canSeeCollection(blocked.id, collections["public"]!), false);
  });

  it("shows a friends-only collection to the owner and friends only", async () => {
    assert.equal(await canSeeCollection(owner.id, collections["friends"]!), true);
    assert.equal(await canSeeCollection(friend.id, collections["friends"]!), true);
    assert.equal(await canSeeCollection(stranger.id, collections["friends"]!), false);
    assert.equal(await canSeeCollection(null, collections["friends"]!), false);
    assert.equal(await canSeeCollection(blocked.id, collections["friends"]!), false);
  });

  it("shows a private collection to nobody but the owner", async () => {
    assert.equal(await canSeeCollection(owner.id, collections["private"]!), true);
    for (const viewer of [friend.id, stranger.id, null]) {
      assert.equal(await canSeeCollection(viewer, collections["private"]!), false);
    }
  });

  it("hides a collection that a moderator hid or removed, except from its owner", async () => {
    for (const key of ["hidden", "removed"]) {
      assert.equal(await canSeeCollection(owner.id, collections[key]!), true, `owner and ${key}`);
      for (const viewer of [friend.id, stranger.id, null]) {
        assert.equal(await canSeeCollection(viewer, collections[key]!), false, `${key} for ${viewer ?? "anonymous"}`);
      }
    }
  });

  it("never shows a private mark inside a public collection to other people", async () => {
    const forStranger = await visibleMarkIds(stranger.id, collections["public"]!);
    assert.deepEqual(forStranger, [publicMark]);
    const anonymous = await visibleMarkIds(null, collections["public"]!);
    assert.deepEqual(anonymous, [publicMark]);
    const forOwner = (await visibleMarkIds(owner.id, collections["public"]!)).sort();
    assert.deepEqual(forOwner, [publicMark, privateMark].sort());
  });

  it("deleting a collection keeps the marks", async () => {
    const temporary = await createCollection(owner.id, { visibility: "public" });
    await addToCollection(temporary, publicMark);
    await query("DELETE FROM collections WHERE id = $1", [temporary]);
    const mark = await query("SELECT 1 FROM marks WHERE id = $1", [publicMark]);
    assert.equal(mark.rowCount, 1);
  });
});

// File: server/tests/db/collections.test.ts
// End of file