/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/launch.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests for the closed-beta features: recording consent, invite codes, the support inbox, "my data", and keeping payment records when an account is deleted.
 *
 * DETAILED EXPLANATION:
 *   CONSENT: a member has not accepted at first; accepting is recorded once (repeating changes nothing); an old version number is refused with 409.
 *   INVITES: a code can be claimed once at a time; a second claim fails until it is released; a used code can never be claimed again; revoked and expired codes are refused; created codes are unique.
 *   SUPPORT: a ticket is created with its first message; a 4th open ticket is refused; another member cannot read or reply to it; a team reply sets "answered" and notifies the member; a member
 *   follow-up reopens it; closing works for the owner only.
 *   MY DATA: contains the member's own tickets and nothing of another member's.
 *   RETENTION: after the member is deleted, the payment record is still there with no member attached.
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/modules/legal, invites, support, mydata; tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { acceptanceStatus, recordAcceptance } from "../../src/modules/legal/legal";
import { claimInvite, createInvites, inviteIsValid, markInviteUsed, releaseInvite, revokeInvite } from "../../src/modules/invites/invites";
import { buildMyData } from "../../src/modules/mydata/mydata";
import { createTicket, memberReply, setTicketStatus, staffReply, ticketThread } from "../../src/modules/support/support";
import { RUN_DB, cleanup, createUser, type TestUser } from "./test-helpers";

const status = (code: number) => (e: unknown) => (e as { status?: number }).status === code;

describe("closed beta features (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let member: TestUser;
  let other: TestUser;
  let staff: TestUser;

  before(async () => {
    member = await createUser("launchmem");
    other = await createUser("launchoth");
    staff = await createUser("launchstaff");
    users.push(member, other, staff);
  });

  after(async () => {
    await query("DELETE FROM invite_codes WHERE note = 'zt'");
    await cleanup(users);
  });

  it("records the acceptance of the current Terms once, and refuses an old version", async () => {
    assert.equal((await acceptanceStatus(member.id)).accepted, false);
    await recordAcceptance(member.id);
    await recordAcceptance(member.id);
    assert.equal((await acceptanceStatus(member.id)).accepted, true);
    assert.equal((await query("SELECT 1 FROM terms_acceptances WHERE user_id = $1", [member.id])).rowCount, 1);
    await assert.rejects(() => recordAcceptance(other.id, "1999-01-01"), status(409));
  });

  it("lets only one sign-up claim an invite code, and never reuses a used code", async () => {
    const [code, second] = await createInvites(staff.id, 2, "zt", 7);
    assert.ok(code && second && code !== second);
    assert.equal(await inviteIsValid(code!), true);
    assert.equal(await claimInvite(code!), true);
    assert.equal(await claimInvite(code!), false, "reserved by the first sign-up");
    await releaseInvite(code!);
    assert.equal(await claimInvite(code!), true, "free again after a failed sign-up");
    await markInviteUsed(code!, `${member.username}@test.invalid`);
    assert.equal(await claimInvite(code!), false, "used codes are finished");
    assert.equal(await inviteIsValid(code!), false);

    assert.equal(await revokeInvite(second!), true);
    assert.equal(await inviteIsValid(second!), false);
    assert.equal(await claimInvite(second!), false);
  });

  it("refuses an expired code", async () => {
    const code = `EMTS-ZZZZ-${randomUUID().slice(0, 4).toUpperCase().replace(/[01OI]/g, "Z")}`;
    await query("INSERT INTO invite_codes (code, note, expires_at) VALUES ($1, 'zt', now() - interval '1 day')", [code]);
    assert.equal(await inviteIsValid(code), false);
    assert.equal(await claimInvite(code), false);
  });

  it("runs a support conversation and keeps it private to its owner", async () => {
    const id = await createTicket(member.id, { category: "question", subject: "How do hunts work?", body: "I would like to know" });
    assert.ok((await ticketThread(id, member.id))!.messages.length === 1);
    assert.equal(await ticketThread(id, other.id), null, "another member cannot read it");
    await assert.rejects(() => memberReply(other.id, id, "hello"), status(404));

    await staffReply(staff.id, id, "Here is how");
    const answered = await ticketThread(id, member.id);
    assert.equal(answered!.ticket.status, "answered");
    assert.equal(answered!.messages.length, 2);
    const notified = await query("SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'system.support'", [member.id]);
    assert.ok((notified.rowCount ?? 0) >= 1);

    await memberReply(member.id, id, "Thanks, one more thing");
    assert.equal((await ticketThread(id, member.id))!.ticket.status, "open");
    assert.equal(await setTicketStatus(id, "closed", other.id), false, "only the owner can close it as a member");
    assert.equal(await setTicketStatus(id, "closed", member.id), true);
  });

  it("limits a member to 3 open tickets", async () => {
    for (let i = 0; i < 3; i++) await createTicket(other.id, { category: "bug", subject: `Problem number ${i}`, body: "details" });
    await assert.rejects(() => createTicket(other.id, { category: "bug", subject: "One too many", body: "details" }), status(400));
  });

  it("puts only the member's own data in 'my data'", async () => {
    const mine = JSON.stringify(await buildMyData(member.id));
    assert.ok(mine.includes("How do hunts work?"));
    assert.ok(!mine.includes("Problem number"), "another member's tickets must not appear");
  });

  it("keeps a payment record after the member is deleted", async () => {
    const payer = await createUser("launchpay");
    const receipt = `ZT${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
    const inserted = await query<{ id: string }>(
      "INSERT INTO payments (user_id, provider, plan_code, amount_kes, status, mpesa_receipt, phone_last4) VALUES ($1, 'simulated', 'plus_month', 199, 'succeeded', $2, '1234') RETURNING id",
      [payer.id, receipt],
    );
    await query("DELETE FROM users WHERE id = $1", [payer.id]);
    const kept = await query<{ user_id: string | null }>("SELECT user_id FROM payments WHERE id = $1", [inserted.rows[0]!.id]);
    assert.equal(kept.rowCount, 1, "the payment record must survive");
    assert.equal(kept.rows[0]!.user_id, null);
    await query("DELETE FROM payments WHERE id = $1", [inserted.rows[0]!.id]);
  });
});

// File: server/tests/db/launch.test.ts
// End of file