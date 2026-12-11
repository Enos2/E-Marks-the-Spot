/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/reliability.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests for the email retry queue and the error tracker, using a FAKE email sender (nothing is really sent).
 *
 * DETAILED EXPLANATION:
 *   QUEUE: a message is sent once and its text is wiped afterwards; a temporary failure schedules a later retry (not due yet, so an immediate second pass does nothing) and the sixth failure
 *   makes it dead; a permanent failure makes it dead at once; two workers running at the same time never send the same message twice (row locking); a message stuck in "sending" for 10
 *   minutes is put back; an admin can retry a dead message (its text is still there) and cancel one (its text is wiped, it cannot be retried).
 *   ERROR TRACKER: the same error twice is ONE row with a count of 2; a resolved error that happens again is reopened; the stored message is scrubbed and no request data is kept.
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/lib/outbox.ts, src/lib/error-capture.ts, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import type { Request } from "express";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { captureError } from "../../src/lib/error-capture";
import type { DeliveryResult, EmailMessage } from "../../src/lib/mailer";
import { MAX_ATTEMPTS, cancelEmail, listDeadEmails, processOutbox, queueEmail, retryDeadEmail } from "../../src/lib/outbox";
import { RUN_DB } from "./test-helpers";

const TO = "zt_queue@test.invalid";

async function row(id: string): Promise<Record<string, unknown>> {
  const result = await query<Record<string, unknown>>("SELECT status, attempts, text_body, html_body, last_error, next_attempt_at FROM email_outbox WHERE id = $1::bigint", [id]);
  return result.rows[0]!;
}

async function makeDue(id: string): Promise<void> {
  await query("UPDATE email_outbox SET next_attempt_at = now() - interval '1 second' WHERE id = $1::bigint", [id]);
}

describe("email retry queue (database)", { skip: !RUN_DB }, () => {
  before(async () => {
    await query("DELETE FROM email_outbox WHERE to_email = $1", [TO]);
  });

  after(async () => {
    await query("DELETE FROM email_outbox WHERE to_email LIKE '%@test.invalid'");
  });

  const ok = async (): Promise<DeliveryResult> => ({ ok: true, permanent: false, error: null });

  it("sends once and wipes the text afterwards", async () => {
    const id = await queueEmail({ kind: "test", to: TO, subject: "Hello", text: "secret text", html: "<p>secret</p>" });
    const seen: EmailMessage[] = [];
    const summary = await processOutbox(50, async (message) => {
      if (message.to === TO) seen.push(message);
      return ok();
    });
    assert.ok(summary.sent >= 1);
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.text, "secret text");
    const stored = await row(id);
    assert.equal(stored["status"], "sent");
    assert.equal(stored["text_body"], "");
    assert.equal(stored["html_body"], null);
  });

  it("retries a temporary failure later and gives up on the sixth", async () => {
    const id = await queueEmail({ kind: "test", to: TO, subject: "Flaky", text: "body" });
    const fail = async (): Promise<DeliveryResult> => ({ ok: false, permanent: false, error: "provider answered 503" });

    await processOutbox(50, fail);
    let stored = await row(id);
    assert.equal(stored["status"], "queued");
    assert.equal(stored["attempts"], 1);
    assert.ok(new Date(stored["next_attempt_at"] as string).getTime() > Date.now() + 60_000, "the next try is scheduled in the future");

    let calls = 0;
    await processOutbox(50, async () => {
      calls += 1;
      return fail();
    });
    assert.equal(calls, 0, "not due yet: nothing is sent");

    for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt++) {
      await makeDue(id);
      await processOutbox(50, fail);
    }
    stored = await row(id);
    assert.equal(stored["status"], "dead");
    assert.equal(stored["attempts"], MAX_ATTEMPTS);
    assert.equal(stored["last_error"], "provider answered 503");
  });

  it("makes a permanent failure dead at once", async () => {
    const id = await queueEmail({ kind: "test", to: TO, subject: "Bad address", text: "body" });
    await processOutbox(50, async () => ({ ok: false, permanent: true, error: "provider answered 422" }));
    assert.equal((await row(id))["status"], "dead");
  });

  it("never sends the same message twice when two workers run at once", async () => {
    const ids = await Promise.all([1, 2, 3, 4, 5].map((n) => queueEmail({ kind: "test", to: TO, subject: `Parallel ${n}`, text: "body" })));
    const sentCount = new Map<string, number>();
    const slow = async (message: EmailMessage): Promise<DeliveryResult> => {
      if (message.to === TO) sentCount.set(message.subject, (sentCount.get(message.subject) ?? 0) + 1);
      await new Promise((resolve) => setTimeout(resolve, 30));
      return ok();
    };
    await Promise.all([processOutbox(50, slow), processOutbox(50, slow)]);
    for (const n of [1, 2, 3, 4, 5]) assert.equal(sentCount.get(`Parallel ${n}`), 1, `message ${n} sent exactly once`);
    for (const id of ids) assert.equal((await row(id))["status"], "sent");
  });

  it("puts a message stuck in 'sending' back in the queue", async () => {
    const id = await queueEmail({ kind: "test", to: TO, subject: "Stuck", text: "body" });
    await query("UPDATE email_outbox SET status = 'sending', updated_at = now() - interval '11 minutes' WHERE id = $1::bigint", [id]);
    await processOutbox(50, ok);
    assert.equal((await row(id))["status"], "sent");
  });

  it("lets an admin retry a dead message and cancel one", async () => {
    const dead = await queueEmail({ kind: "test", to: TO, subject: "Dead one", text: "still here" });
    await processOutbox(50, async () => ({ ok: false, permanent: true, error: "nope" }));
    assert.ok((await listDeadEmails(100)).some((d) => d.id === dead && d.to === "z***@test.invalid"), "recipient is masked in the list");

    assert.equal(await retryDeadEmail(dead), true);
    assert.equal((await row(dead))["status"], "queued");
    assert.equal(await retryDeadEmail(dead), false, "only dead messages can be retried");

    assert.equal(await cancelEmail(dead), true);
    const cancelled = await row(dead);
    assert.equal(cancelled["status"], "cancelled");
    assert.equal(cancelled["text_body"], "", "the text is wiped");
    assert.equal(await retryDeadEmail(dead), false, "a cancelled message cannot come back");
  });
});

class ZtError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZtError";
  }
}

describe("error tracker (database)", { skip: !RUN_DB }, () => {
  const fakeRequest = { method: "POST", baseUrl: "/api/v1/zt", route: { path: "/:id" }, requestId: "req-zt-1", body: { password: "hunter2" }, ip: "1.2.3.4" } as unknown as Request;

  before(async () => {
    await query("DELETE FROM error_events WHERE name = 'ZtError'");
  });

  after(async () => {
    await query("DELETE FROM error_events WHERE name = 'ZtError'");
  });

  it("groups the same error into one row, and keeps no request data", async () => {
    await captureError(new ZtError("Could not save for jane@example.com, code 12345678"), fakeRequest);
    await captureError(new ZtError("Could not save for bob@example.com, code 87654321"), fakeRequest);
    const rows = await query<Record<string, unknown>>("SELECT * FROM error_events WHERE name = 'ZtError'");
    assert.equal(rows.rowCount, 1);
    const stored = rows.rows[0]!;
    assert.equal(stored["occurrences"], 2);
    assert.equal(stored["route"], "POST /api/v1/zt/:id", "the route pattern, not the real path");
    assert.equal(stored["sample_request_id"], "req-zt-1");
    const text = JSON.stringify(stored);
    for (const secret of ["jane@example.com", "bob@example.com", "12345678", "hunter2", "1.2.3.4"]) assert.ok(!text.includes(secret), `"${secret}" must not be stored`);
  });

  it("reopens a resolved error that happens again, and leaves an ignored one ignored", async () => {
    await query("UPDATE error_events SET status = 'resolved' WHERE name = 'ZtError'");
    await captureError(new ZtError("Could not save for x@example.com, code 11111111"), fakeRequest);
    assert.equal((await query<{ status: string }>("SELECT status FROM error_events WHERE name = 'ZtError'")).rows[0]!.status, "open");

    await query("UPDATE error_events SET status = 'ignored' WHERE name = 'ZtError'");
    await captureError(new ZtError("Could not save for y@example.com, code 22222222"), fakeRequest);
    assert.equal((await query<{ status: string }>("SELECT status FROM error_events WHERE name = 'ZtError'")).rows[0]!.status, "ignored");
  });
});

// File: server/tests/db/reliability.test.ts
// End of file