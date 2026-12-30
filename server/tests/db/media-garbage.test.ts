/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/media-garbage.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database test that picture files are queued for deletion when their rows disappear (even through a whole listing or account being deleted), and that a file still in use is never destroyed.
 *
 * DETAILED EXPLANATION:
 *   A business listing with a picture is created, then the whole listing is deleted: the picture's file name must appear in media_garbage (the cascade fires the trigger). Then the job runs:
 *   when Cloudinary is not configured it leaves the queue alone and says why; when it is configured the queue is emptied. A second case deletes a picture row and creates it again with the SAME file
 *   in one transaction: after the job, the row is still there and the queue has no entry for it (the safety net kept it).
 *   Skipped unless TEST_DB=yes (see docs/TESTING.md). With Cloudinary configured the job really asks Cloudinary to delete the (made-up) test names, which Cloudinary answers with "not found".
 *
 * CONNECTS TO: src/jobs/media-garbage.ts, migration 016, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { cloudinaryEnabled } from "../../src/config/config";
import { query, withTransaction } from "../../src/db/database";
import { runMediaGarbage } from "../../src/jobs/media-garbage";
import { RUN_DB, cleanup, createUser, type TestUser } from "./test-helpers";

async function newBusinessWithPicture(ownerId: string): Promise<{ businessId: string; publicId: string }> {
  const business = await query<{ id: string }>(
    `INSERT INTO businesses (owner_id, slug, name, category, description, location)
     VALUES ($1, $2, 'ZT Garbage Cafe', 'food', 'x', ST_SetSRID(ST_MakePoint(36.82, -1.29), 4326)::geography) RETURNING id`,
    [ownerId, `zt-${randomUUID().slice(0, 8)}`],
  );
  const publicId = `zt-garbage/${randomUUID()}`;
  await query("INSERT INTO business_media (business_id, public_id, url, kind) VALUES ($1, $2, 'https://example.invalid/x.jpg', 'photo')", [business.rows[0]!.id, publicId]);
  return { businessId: business.rows[0]!.id, publicId };
}

describe("picture clean-up queue (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let owner: TestUser;

  before(async () => {
    owner = await createUser("garbage");
    users.push(owner);
    await query("DELETE FROM media_garbage WHERE public_id LIKE 'zt-garbage/%'");
  });

  after(async () => {
    await query("DELETE FROM media_garbage WHERE public_id LIKE 'zt-garbage/%'");
    await cleanup(users);
  });

  it("queues the file when the whole listing is deleted, and the job handles it", async () => {
    const { businessId, publicId } = await newBusinessWithPicture(owner.id);
    await query("DELETE FROM businesses WHERE id = $1", [businessId]);
    const queued = await query("SELECT 1 FROM media_garbage WHERE public_id = $1", [publicId]);
    assert.equal(queued.rowCount, 1, "the cascade delete must queue the file");

    const result = await runMediaGarbage(200);
    const stillQueued = await query("SELECT 1 FROM media_garbage WHERE public_id = $1", [publicId]);
    if (cloudinaryEnabled) {
      assert.equal(result.skipped, null);
      assert.equal(stillQueued.rowCount, 0, "the queue is emptied when Cloudinary is configured");
    } else {
      assert.match(result.skipped ?? "", /not configured/);
      assert.equal(stillQueued.rowCount, 1, "nothing is lost when Cloudinary is not configured");
    }
  });

  it("never destroys a file that is still in use", { skip: !cloudinaryEnabled }, async () => {
    const { businessId, publicId } = await newBusinessWithPicture(owner.id);
    await withTransaction(async (client) => {
      await client.query("DELETE FROM business_media WHERE public_id = $1", [publicId]);
      await client.query("INSERT INTO business_media (business_id, public_id, url, kind) VALUES ($1, $2, 'https://example.invalid/x.jpg', 'photo')", [businessId, publicId]);
    });
    assert.equal((await query("SELECT 1 FROM media_garbage WHERE public_id = $1", [publicId])).rowCount, 1, "the delete queued it");

    const result = await runMediaGarbage(200);
    assert.ok(result.keptInUse >= 1);
    assert.equal((await query("SELECT 1 FROM media_garbage WHERE public_id = $1", [publicId])).rowCount, 0);
    assert.equal((await query("SELECT 1 FROM business_media WHERE public_id = $1", [publicId])).rowCount, 1, "the picture row is untouched");
  });
});

// File: server/tests/db/media-garbage.test.ts
// End of file