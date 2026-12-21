/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/business-images.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests for business logos and photos: ownership checks, the limits, moderator approval, and that nothing is public before approval.
 *
 * DETAILED EXPLANATION:
 *   - A picture uploaded by the owner starts PENDING and is not public; after approval it is public (logo in the directory list, logo and photos on the place); a rejected picture is deleted.
 *   - Refused: an upload that belongs to someone else, an upload outside the member's own folder, an upload used twice, attaching to someone else's listing, and a 5th photo.
 *   - A new logo replaces the old one. Pictures of a listing that is not public (pending) are never public even when approved.
 *   Skipped unless TEST_DB=yes. Needs Cloudinary to be configured in the environment (the same setting the photo uploads use), otherwise the attach tests are skipped by the server's own check.
 *
 * CONNECTS TO: src/modules/business/business-images.ts, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { cloudinaryEnabled, env } from "../../src/config/config";
import { query } from "../../src/db/database";
import { MAX_PHOTOS, attachBusinessImage, listLogos, publicImages, reviewBusinessImage } from "../../src/modules/business/business-images";
import { RUN_DB, cleanup, createUser, type TestUser } from "./test-helpers";

const skip = !RUN_DB || !cloudinaryEnabled;

async function newBusiness(ownerId: string, status = "approved"): Promise<{ id: string; slug: string }> {
  const slug = `zt-${randomUUID().slice(0, 8)}`;
  const result = await query<{ id: string }>(
    `INSERT INTO businesses (owner_id, slug, name, category, description, location, status, listed_until)
     VALUES ($1, $2, 'ZT Image Cafe', 'food', 'x', ST_SetSRID(ST_MakePoint(36.82, -1.29), 4326)::geography, $3, now() + interval '30 days') RETURNING id`,
    [ownerId, slug, status],
  );
  return { id: result.rows[0]!.id, slug };
}

async function newUpload(userId: string): Promise<string> {
  const publicId = `${env.CLOUDINARY_FOLDER}/hunt/${userId}/${randomUUID()}`;
  await query("INSERT INTO media_uploads (public_id, owner_id, purpose) VALUES ($1, $2, 'hunt')", [publicId, userId]);
  return publicId;
}

const rejects = (status: number) => (e: unknown) => (e as { status?: number }).status === status;

describe("business pictures (database)", { skip }, () => {
  const users: TestUser[] = [];
  let owner: TestUser;
  let stranger: TestUser;
  let live: { id: string; slug: string };
  let waiting: { id: string; slug: string };

  before(async () => {
    owner = await createUser("imgowner");
    stranger = await createUser("imgother");
    users.push(owner, stranger);
    live = await newBusiness(owner.id);
    waiting = await newBusiness(owner.id, "pending");
  });

  after(async () => {
    await cleanup(users);
  });

  it("keeps a new logo pending and non-public, then shows it after approval", async () => {
    const id = await attachBusinessImage(owner.id, live.id, { publicId: await newUpload(owner.id), kind: "logo" });
    assert.deepEqual(await listLogos([live.id]), {});
    assert.equal((await publicImages(live.slug))!.logo, null);

    assert.equal(await reviewBusinessImage(id, "approve"), true);
    assert.ok((await listLogos([live.id]))[live.id]);
    assert.ok((await publicImages(live.slug))!.logo);
  });

  it("replaces the old logo with a new one", async () => {
    await attachBusinessImage(owner.id, live.id, { publicId: await newUpload(owner.id), kind: "logo" });
    const logos = await query("SELECT 1 FROM business_media WHERE business_id = $1 AND kind = 'logo'", [live.id]);
    assert.equal(logos.rowCount, 1);
  });

  it("refuses someone else's upload, a foreign folder, a reused upload and someone else's listing", async () => {
    const strangerUpload = await newUpload(stranger.id);
    await assert.rejects(() => attachBusinessImage(owner.id, live.id, { publicId: strangerUpload, kind: "photo" }), rejects(400));
    await assert.rejects(() => attachBusinessImage(owner.id, live.id, { publicId: `${env.CLOUDINARY_FOLDER}/hunt/${owner.id}/${randomUUID()}`, kind: "photo" }), rejects(400), "never signed");
    const mine = await newUpload(owner.id);
    await attachBusinessImage(owner.id, live.id, { publicId: mine, kind: "photo" });
    await assert.rejects(() => attachBusinessImage(owner.id, live.id, { publicId: mine, kind: "photo" }), rejects(400), "already used");
    await assert.rejects(() => attachBusinessImage(stranger.id, live.id, { publicId: await newUpload(stranger.id), kind: "photo" }), rejects(404));
  });

  it("allows at most four photos", async () => {
    const biz = await newBusiness(owner.id);
    for (let i = 0; i < MAX_PHOTOS; i++) await attachBusinessImage(owner.id, biz.id, { publicId: await newUpload(owner.id), kind: "photo" });
    await assert.rejects(() => attachBusinessImage(owner.id, biz.id, { publicId: await newUpload(owner.id), kind: "photo" }), rejects(400));
  });

  it("deletes a rejected picture and never shows pictures of a listing that is not public", async () => {
    const id = await attachBusinessImage(owner.id, live.id, { publicId: await newUpload(owner.id), kind: "photo" });
    assert.equal(await reviewBusinessImage(id, "reject", "Not suitable"), true);
    assert.equal((await query("SELECT 1 FROM business_media WHERE id = $1", [id])).rowCount, 0);
    assert.equal(await reviewBusinessImage(id, "approve"), false, "nothing left to approve");

    const hidden = await attachBusinessImage(owner.id, waiting.id, { publicId: await newUpload(owner.id), kind: "logo" });
    await reviewBusinessImage(hidden, "approve");
    assert.deepEqual(await listLogos([waiting.id]), {});
    assert.equal(await publicImages(waiting.slug), null);
  });
});

// File: server/tests/db/business-images.test.ts
// End of file