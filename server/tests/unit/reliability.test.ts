/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/reliability.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Unit tests (no database, no network) for the reliability tools: retry timing, email masking, how email provider answers are classified, the List-Unsubscribe headers, and the error tracker's
 *   privacy scrubbing, grouping and filtering.
 *
 * DETAILED EXPLANATION:
 *   RETRY: the waits grow 2, 10, 30, 120, 480 minutes and then stay at 480; the limit is 6 tries.
 *   PROVIDER ANSWERS: 429 and server errors (5xx) are worth retrying, client errors (400, 401, 403, 404, 422) are permanent.
 *   HEADERS: with an API address the summary email gets a one-click unsubscribe header pair; without one it gets a single link to the website page; no header value can contain a line break.
 *   SCRUBBING: emails, tokens, database addresses, secrets written as key=value, URL query strings and long numbers never survive into a stored error message.
 *   GROUPING: the same error with different numbers or ids gets the SAME fingerprint, a different message or place gets another; the first code location of a stack is found.
 *   FILTER: only unexpected errors (500 or no status) are captured; wrong input, not signed in, not allowed, not found and rate limits are not.
 *
 * CONNECTS TO: src/lib/outbox.ts, src/lib/mailer.ts, src/lib/error-capture.ts, src/jobs/digest.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { buildUnsubscribeHeaders } from "../../src/jobs/digest";
import { fingerprintOf, scrubMessage, shouldCapture, topFrame } from "../../src/lib/error-capture";
import { classifyHttpStatus } from "../../src/lib/mailer";
import { MAX_ATTEMPTS, backoffMinutes, maskEmail } from "../../src/lib/outbox";

describe("email retry timing", () => {
  it("waits longer after each failure and then stays at the longest wait", () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6, 9].map(backoffMinutes), [2, 10, 30, 120, 480, 480, 480]);
    assert.equal(backoffMinutes(0), 2, "a nonsense value is treated as the first failure");
    assert.equal(MAX_ATTEMPTS, 6);
  });

  it("masks recipients", () => {
    assert.equal(maskEmail("jane@example.com"), "j***@example.com");
    assert.equal(maskEmail("@example.com"), "***");
    assert.equal(maskEmail("nonsense"), "***");
  });
});

describe("email provider answers", () => {
  it("retries rate limits and server errors, never client errors", () => {
    for (const status of [408, 429, 500, 502, 503, 504]) assert.equal(classifyHttpStatus(status), "retry", String(status));
    for (const status of [400, 401, 403, 404, 422]) assert.equal(classifyHttpStatus(status), "permanent", String(status));
  });
});

describe("List-Unsubscribe headers", () => {
  const token = `${randomUUID()}.abc-DEF_123`;

  it("gives a one-click pair when the public API address is known", () => {
    const headers = buildUnsubscribeHeaders({ token, appUrl: "https://app.example.com/", apiUrl: "https://api.example.com/" });
    assert.equal(headers["List-Unsubscribe"], `<https://api.example.com/api/v1/digest/one-click?token=${token}>`);
    assert.equal(headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  });

  it("falls back to the website page without the one-click pair", () => {
    const headers = buildUnsubscribeHeaders({ token, appUrl: "https://app.example.com/", apiUrl: null });
    assert.equal(headers["List-Unsubscribe"], `<https://app.example.com/unsubscribe?token=${token}>`);
    assert.equal(headers["List-Unsubscribe-Post"], undefined);
  });

  it("never lets a header contain a line break", () => {
    const headers = buildUnsubscribeHeaders({ token, appUrl: "https://app.example.com", apiUrl: "https://api.example.com" });
    for (const value of Object.values(headers)) assert.ok(!/[\r\n]/.test(value));
  });
});

describe("error message scrubbing", () => {
  it("removes emails, tokens, database addresses, secrets and long numbers", () => {
    const text = scrubMessage(
      "Failed for jane@example.com with postgresql://user:pass@host/db and bearer abcdef.ghi and token=xyz123 phone 254712345678 jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig_ABCDEFG",
    );
    for (const secret of ["jane@example.com", "user:pass", "abcdef.ghi", "xyz123", "254712345678", "eyJhbGciOiJIUzI1NiJ9", "sig_ABCDEFG"]) assert.ok(!text.includes(secret), `"${secret}" must be removed from: ${text}`);
    assert.match(text, /\[email\]/);
    assert.match(text, /\[database-url\]/);
  });

  it("strips URL query strings and cuts long text", () => {
    assert.ok(!scrubMessage("GET https://x.example.com/a/b?token=SECRET&x=1 failed").includes("SECRET"));
    assert.equal(scrubMessage("x".repeat(1000)).length, 300);
  });
});

describe("error grouping", () => {
  const stack = "Error: boom\n    at handler (/app/node_modules/express/lib/router.js:10:3)\n    at save (/app/src/modules/marks/marks.ts:123:15)";

  it("finds the first location in our own code", () => {
    assert.equal(topFrame(stack), "marks.ts:123");
    assert.equal(topFrame(undefined), null);
    assert.equal(topFrame("Error: x\n    at node:internal/process:1:1"), null);
  });

  it("gives the same fingerprint when only numbers and ids differ", () => {
    const a = fingerprintOf("Error", `Cannot find mark ${randomUUID()} for user 12345`, stack);
    const b = fingerprintOf("Error", `Cannot find mark ${randomUUID()} for user 98765`, stack);
    assert.equal(a, b);
    assert.match(a, /^[0-9a-f]{16}$/);
  });

  it("gives another fingerprint for another message or place", () => {
    const base = fingerprintOf("Error", "boom", stack);
    assert.notEqual(base, fingerprintOf("Error", "different failure", stack));
    assert.notEqual(base, fingerprintOf("TypeError", "boom", stack));
    assert.notEqual(base, fingerprintOf("Error", "boom", stack.replace("marks.ts:123", "users.ts:5")));
  });
});

describe("which errors are captured", () => {
  it("captures unexpected errors and ignores client errors", () => {
    assert.equal(shouldCapture(new Error("boom")), true);
    assert.equal(shouldCapture({ status: 500 }), true);
    assert.equal(shouldCapture("a string"), true);
    for (const status of [400, 401, 403, 404, 409, 422, 429]) assert.equal(shouldCapture({ status }), false, String(status));
    assert.equal(shouldCapture({ statusCode: 413 }), false);
  });
});

// File: server/tests/unit/reliability.test.ts
// End of file