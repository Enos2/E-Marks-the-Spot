/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/business.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests for Places: who can see a listing, the order and the distance filter of the directory, sponsored hunts, and reporting a listing.
 *
 * DETAILED EXPLANATION:
 *   VISIBILITY: only approved listings inside their listing period appear in the directory and by address; pending, rejected, suspended, expired listings do not, and neither does a listing whose
 *   owner is suspended. The public answer never contains the owner's username or email.
 *   ORDER AND DISTANCE: Featured listings come first; with a location, nearer comes first and places outside the radius are left out.
 *   SPONSORED HUNTS: a request needs a live listing, an OPEN hunt owned by the same member; someone else's hunt, an invite-only hunt and an unlisted business are refused; a pending request is not
 *   shown; once approved it is shown only while the hunt is active, open, visible and the business is still listed; a second business cannot take an approved sponsored hunt.
 *   REPORTS: the reports table accepts the target type "business".
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/modules/business/business.ts, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { getPublicBusiness, listDirectory, listSponsoredHunts, requestSponsorship } from "../../src/modules/business/business";
import { RUN_DB, cleanup, createUser, type TestUser } from "./test-helpers";

interface Options {
  name: string;
  status?: string;
  until?: string | null;
  featured?: boolean;
  lat?: number;
  lng?: number;
}

async function insertBusiness(ownerId: string, o: Options): Promise<{ id: string; slug: string }> {
  const slug = `zt-${randomUUID().slice(0, 8)}`;
  const result = await query<{ id: string }>(
    `INSERT INTO businesses (owner_id, slug, name, category, description, location, status, listed_until, featured)
     VALUES ($1, $2, $3, 'food', $4, ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography, $7, $8::timestamptz, $9) RETURNING id`,
    [ownerId, slug, o.name, `About ${o.name}`, o.lng ?? 36.8219, o.lat ?? -1.2921, o.status ?? "approved", o.until === undefined ? "now() + interval '30 days'" : o.until, o.featured ?? false],
  ).catch(async () => {
    // "now() + interval" cannot be passed as a parameter: use the SQL expression form below.
    return query<{ id: string }>(
      `INSERT INTO businesses (owner_id, slug, name, category, description, location, status, listed_until, featured)
       VALUES ($1, $2, $3, 'food', $4, ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography, $7, ${o.until === null ? "NULL" : o.until === undefined ? "now() + interval '30 days'" : `'${o.until}'::timestamptz`}, $8) RETURNING id`,
      [ownerId, slug, o.name, `About ${o.name}`, o.lng ?? 36.8219, o.lat ?? -1.2921, o.status ?? "approved", o.featured ?? false],
    );
  });
  return { id: result.rows[0]!.id, slug };
}

async function insertHunt(ownerId: string, o: { visibility?: string; status?: string; moderation?: string } = {}): Promise<string> {
  const result = await query<{ id: string }>(
    "INSERT INTO hunts (owner_id, title, visibility, status, moderation_status) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [ownerId, `ZT hunt ${randomUUID().slice(0, 6)}`, o.visibility ?? "open", o.status ?? "active", o.moderation ?? "ok"],
  );
  return result.rows[0]!.id;
}

describe("Places directory (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let owner: TestUser;
  let other: TestUser;
  let suspendedOwner: TestUser;
  const ids: Record<string, { id: string; slug: string }> = {};

  before(async () => {
    owner = await createUser("bizowner");
    other = await createUser("bizother");
    suspendedOwner = await createUser("bizsusp", "suspended");
    users.push(owner, other, suspendedOwner);

    ids["live"] = await insertBusiness(owner.id, { name: "ZT Live Cafe" });
    ids["featured"] = await insertBusiness(owner.id, { name: "ZT Zebra Featured", featured: true });
    ids["pending"] = await insertBusiness(owner.id, { name: "ZT Pending Cafe", status: "pending" });
    ids["rejected"] = await insertBusiness(owner.id, { name: "ZT Rejected Cafe", status: "rejected" });
    ids["suspended"] = await insertBusiness(owner.id, { name: "ZT Suspended Cafe", status: "suspended" });
    ids["expired"] = await insertBusiness(owner.id, { name: "ZT Expired Cafe", until: "2020-01-01" });
    ids["noperiod"] = await insertBusiness(owner.id, { name: "ZT No Period Cafe", until: null });
    ids["ownersusp"] = await insertBusiness(suspendedOwner.id, { name: "ZT Suspended Owner Cafe" });
    ids["near"] = await insertBusiness(other.id, { name: "ZT Near Cafe", lat: -1.2921, lng: 36.8219 });
    ids["far"] = await insertBusiness(other.id, { name: "ZT Far Cafe", lat: -4.0435, lng: 39.6682 });
  });

  after(async () => {
    await cleanup(users);
  });

  const names = (items: Array<{ name: string }>): string[] => items.map((i) => i.name).filter((n) => n.startsWith("ZT "));

  it("lists only approved listings inside their period, with an active owner", async () => {
    const found = names((await listDirectory({ q: "ZT ", limit: 30, offset: 0 })).items);
    assert.ok(found.includes("ZT Live Cafe"));
    for (const hidden of ["ZT Pending Cafe", "ZT Rejected Cafe", "ZT Suspended Cafe", "ZT Expired Cafe", "ZT No Period Cafe", "ZT Suspended Owner Cafe"]) assert.ok(!found.includes(hidden), `${hidden} must not be public`);
  });

  it("answers by address only for public listings and never shows the owner", async () => {
    const live = await getPublicBusiness(ids["live"]!.slug);
    assert.ok(live);
    assert.ok(!JSON.stringify(live).includes(owner.username), "the owner's username must not appear");
    assert.equal(await getPublicBusiness(ids["pending"]!.slug), null);
    assert.equal(await getPublicBusiness(ids["expired"]!.slug), null);
    assert.equal(await getPublicBusiness(ids["suspended"]!.slug), null);
  });

  it("puts Featured listings first, then A to Z", async () => {
    const found = names((await listDirectory({ q: "ZT ", limit: 30, offset: 0 })).items);
    assert.equal(found[0], "ZT Zebra Featured", "featured first even though it sorts last by name");
    assert.deepEqual(found.slice(1), [...found.slice(1)].sort());
  });

  it("orders by distance and leaves out places beyond the radius when a location is given", async () => {
    const near = await listDirectory({ q: "ZT ", lat: -1.2921, lng: 36.8219, radiusKm: 25, limit: 30, offset: 0 });
    const found = names(near.items);
    assert.ok(found.includes("ZT Near Cafe"));
    assert.ok(!found.includes("ZT Far Cafe"), "Mombasa is far outside 25 km of Nairobi");
    const nearest = near.items.find((i) => i.name === "ZT Near Cafe");
    assert.ok(nearest!.distanceM !== null && nearest!.distanceM < 1000);
  });

  it("accepts a report about a business", async () => {
    await query("INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES ($1, 'business', $2::uuid, 'Test report')", [other.id, ids["live"]!.id]);
    const stored = await query("SELECT 1 FROM reports WHERE target_type = 'business' AND target_id = $1::uuid", [ids["live"]!.id]);
    assert.equal(stored.rowCount, 1);
    await query("DELETE FROM reports WHERE target_type = 'business' AND target_id = $1::uuid", [ids["live"]!.id]);
  });
});

describe("sponsored hunts (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let owner: TestUser;
  let stranger: TestUser;
  let business: { id: string; slug: string };
  let unlisted: { id: string; slug: string };
  let openHunt = "";

  before(async () => {
    owner = await createUser("sponsor");
    stranger = await createUser("sponstr");
    users.push(owner, stranger);
    business = await insertBusiness(owner.id, { name: "ZT Sponsor Cafe" });
    unlisted = await insertBusiness(owner.id, { name: "ZT Unlisted Sponsor", status: "pending" });
    openHunt = await insertHunt(owner.id);
  });

  after(async () => {
    await cleanup(users);
  });

  const shown = async (): Promise<string[]> => (await listSponsoredHunts(50)).map((h) => h.huntId);

  it("refuses someone else's hunt, an invite-only hunt and an unlisted business", async () => {
    await assert.rejects(() => requestSponsorship(stranger.id, business.id, openHunt, null), (e: unknown) => (e as { status?: number }).status === 404, "not the business owner");
    const foreign = await insertHunt(stranger.id);
    await assert.rejects(() => requestSponsorship(owner.id, business.id, foreign, null), (e: unknown) => (e as { status?: number }).status === 400, "not the hunt owner");
    const invite = await insertHunt(owner.id, { visibility: "invite_only" });
    await assert.rejects(() => requestSponsorship(owner.id, business.id, invite, null), (e: unknown) => (e as { status?: number }).status === 400, "invite-only hunt");
    await assert.rejects(() => requestSponsorship(owner.id, unlisted.id, openHunt, null), (e: unknown) => (e as { status?: number }).status === 400, "business not live");
  });

  it("keeps a pending request hidden and shows an approved one only while everything still qualifies", async () => {
    await requestSponsorship(owner.id, business.id, openHunt, "Free coffee for finishers");
    assert.ok(!(await shown()).includes(openHunt), "pending is not shown");

    await query("UPDATE hunt_sponsorships SET status = 'approved' WHERE hunt_id = $1", [openHunt]);
    assert.ok((await shown()).includes(openHunt), "approved and active is shown");
    assert.equal((await getPublicBusiness(business.slug))!.sponsoredHunts.length, 1);

    await query("UPDATE hunts SET status = 'draft' WHERE id = $1", [openHunt]);
    assert.ok(!(await shown()).includes(openHunt), "a draft hunt is not shown");
    await query("UPDATE hunts SET status = 'active', moderation_status = 'hidden' WHERE id = $1", [openHunt]);
    assert.ok(!(await shown()).includes(openHunt), "a hidden hunt is not shown");
    await query("UPDATE hunts SET moderation_status = 'ok' WHERE id = $1", [openHunt]);
    assert.ok((await shown()).includes(openHunt));

    await query("UPDATE businesses SET status = 'suspended' WHERE id = $1", [business.id]);
    assert.ok(!(await shown()).includes(openHunt), "a suspended business no longer sponsors");
    await query("UPDATE businesses SET status = 'approved' WHERE id = $1", [business.id]);
  });

  it("does not let a second business take an approved sponsored hunt", async () => {
    const second = await insertBusiness(owner.id, { name: "ZT Second Sponsor" });
    await assert.rejects(() => requestSponsorship(owner.id, second.id, openHunt, null), (e: unknown) => (e as { status?: number }).status === 409);
  });
});

// File: server/tests/db/business.test.ts
// End of file