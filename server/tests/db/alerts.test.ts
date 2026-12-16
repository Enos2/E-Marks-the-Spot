/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/alerts.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database test for the operations alert job: it measures real numbers, tells the admin, queues an email, saves its state, and does not repeat itself inside the cooldown.
 *
 * DETAILED EXPLANATION:
 *   A test admin (role admin, verified email) is created and a DEAD email is inserted. runOpsAlerts() is called with onlyUserIds = [the test admin], so REAL admins are never alerted by a test.
 *   Expected: "emails_dead" is among the alerts sent; the test admin has an in-app notification of type admin.alert; an email of kind ops-alert is queued for them; the saved state has a sent time;
 *   a second run right away does not send "emails_dead" again (cooldown); and when the dead email is removed, the next run clears the cooldown (recovery).
 *   The test clears the saved alert state before and after (this only resets cooldowns). Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/jobs/ops-alerts.ts, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { runOpsAlerts } from "../../src/jobs/ops-alerts";
import { RUN_DB, cleanup, createUser, type TestUser } from "./test-helpers";

describe("operations alerts (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let admin: TestUser;

  before(async () => {
    admin = await createUser("alertadmin");
    users.push(admin);
    await query("UPDATE users SET role_id = (SELECT id FROM roles WHERE name = 'admin'), email_verified_at = now() WHERE id = $1", [admin.id]);
    await query("DELETE FROM ops_alert_state");
    await query("INSERT INTO email_outbox (kind, to_email, subject, text_body, status) VALUES ('test', 'zt_alert@test.invalid', 'Dead one', 'x', 'dead')");
  });

  after(async () => {
    await query("DELETE FROM ops_alert_state");
    await cleanup(users);
  });

  it("tells the admin about dead emails, queues an email, saves its state and does not repeat inside the cooldown", async () => {
    const first = await runOpsAlerts({ onlyUserIds: [admin.id] });
    assert.ok(first.sent.includes("emails_dead"), `sent: ${first.sent.join(", ")}`);
    assert.equal(first.recipients, 1);

    const notice = await query("SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'admin.alert'", [admin.id]);
    assert.ok((notice.rowCount ?? 0) >= 1, "an in-app notification");
    const email = await query("SELECT 1 FROM email_outbox WHERE kind = 'ops-alert' AND to_email = $1", [`${admin.username}@test.invalid`]);
    assert.ok((email.rowCount ?? 0) >= 1, "an email was queued");
    const state = await query<{ last_sent_at: Date | null }>("SELECT last_sent_at FROM ops_alert_state WHERE key = 'emails_dead'");
    assert.ok(state.rows[0]?.last_sent_at, "the state remembers it was sent");

    const second = await runOpsAlerts({ onlyUserIds: [admin.id] });
    assert.ok(!second.sent.includes("emails_dead"), "not repeated inside the 12 hour cooldown");
  });

  it("clears the cooldown when the problem is gone", async () => {
    await query("DELETE FROM email_outbox WHERE status = 'dead' AND to_email = 'zt_alert@test.invalid'");
    const stillDead = await query("SELECT 1 FROM email_outbox WHERE status = 'dead'");
    if ((stillDead.rowCount ?? 0) > 0) return; // other dead emails exist in this database: recovery cannot be observed
    await runOpsAlerts({ onlyUserIds: [admin.id] });
    const state = await query<{ last_sent_at: Date | null }>("SELECT last_sent_at FROM ops_alert_state WHERE key = 'emails_dead'");
    assert.equal(state.rows[0]?.last_sent_at, null);
  });
});

// File: server/tests/db/alerts.test.ts
// End of file