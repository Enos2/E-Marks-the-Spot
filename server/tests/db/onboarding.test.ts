/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/onboarding.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests for the "Getting started" checklist and the Beta health numbers.
 *
 * DETAILED EXPLANATION:
 *   A brand-new member has every step undone. Each action then ticks exactly its own step: verifying the email, marking a spot (a deleted mark does not count), adding an emergency contact,
 *   following someone (only an accepted follow), picking interests, and adding a bio. The steps belong to the caller only: another member's actions never tick them.
 *   The Beta health overview returns whole numbers for every field, a 14-day signup series that ends today, and no text that looks like personal data (no "@").
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/modules/onboarding/onboarding.ts, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { betaOverview, onboardingSteps } from "../../src/modules/onboarding/onboarding";
import { RUN_DB, cleanup, createMark, createUser, follow, type TestUser } from "./test-helpers";

const doneIds = async (userId: string): Promise<string[]> => (await onboardingSteps(userId)).filter((s) => s.done).map((s) => s.id).sort();

describe("getting started and beta health (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let member: TestUser;
  let other: TestUser;

  before(async () => {
    member = await createUser("onbmember");
    other = await createUser("onbother");
    users.push(member, other);
  });

  after(async () => {
    await cleanup(users);
  });

  it("starts with every step undone", async () => {
    assert.deepEqual(await doneIds(member.id), []);
    assert.equal((await onboardingSteps(member.id)).length, 7);
  });

  it("ticks each step only for its own action, and only for the caller", async () => {
    await query("UPDATE users SET email_verified_at = now() WHERE id = $1", [member.id]);
    assert.deepEqual(await doneIds(member.id), ["verify"]);

    const mark = await createMark(member.id);
    assert.deepEqual(await doneIds(member.id), ["mark", "verify"]);
    await query("UPDATE marks SET deleted_at = now() WHERE id = $1", [mark]);
    assert.deepEqual(await doneIds(member.id), ["verify"], "a deleted mark does not count");

    await query("INSERT INTO emergency_contacts (user_id, name, phone_enc) VALUES ($1, 'Test contact', 'encrypted')", [member.id]);
    await follow(member.id, other.id);
    await query("INSERT INTO user_interests (user_id, picker_done_at) VALUES ($1, now())", [member.id]);
    await query("UPDATE users SET bio = 'Loves hiking' WHERE id = $1", [member.id]);
    assert.deepEqual(await doneIds(member.id), ["contact", "follow", "interests", "profile", "verify"]);

    assert.deepEqual(await doneIds(other.id), [], "another member's actions never tick my steps");
  });

  it("does not count a follow that is still waiting for approval", async () => {
    const third = await createUser("onbthird");
    users.push(third);
    await query("INSERT INTO follows (follower_id, followee_id, status) VALUES ($1, $2, 'pending')", [third.id, other.id]);
    assert.ok(!(await doneIds(third.id)).includes("follow"));
  });

  it("gives whole-number beta health figures and a 14-day signup series without personal data", async () => {
    const overview = await betaOverview();
    for (const [key, value] of Object.entries(overview)) {
      if (key === "signupsPerDay") continue;
      assert.equal(typeof value, "number", key);
      assert.ok(Number.isInteger(value), key);
    }
    assert.equal(overview.signupsPerDay.length, 14);
    assert.ok(overview.signupsPerDay.reduce((sum, d) => sum + d.n, 0) >= 3, "the three test members were created today");
    assert.ok(!JSON.stringify(overview).includes("@"));
  });
});

// File: server/tests/db/onboarding.test.ts
// End of file