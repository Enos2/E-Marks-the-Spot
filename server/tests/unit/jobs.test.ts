/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/jobs.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Unit tests (no database) for the job scheduling rules and for the weekly summary email: when a job is due, the unsubscribe token, and what the email says.
 *
 * DETAILED EXPLANATION:
 *   SCHEDULING (dates are in UTC; 9 December 2026 is a Wednesday): the latest daily and weekly slots are found correctly, including just before a slot; a job is due when its last success is
 *   older than the latest slot; a job that has NEVER run is due only shortly after a slot (so a deployment on a Wednesday does not fire Monday's job); interval jobs wait their interval;
 *   the next run time is slot + period once the job is up to date.
 *   UNSUBSCRIBE TOKEN: a token verifies for its own key, and is refused when it is tampered with, signed with another key, for another member, or malformed.
 *   EMAIL: nothing to report gives null (no empty emails) unless forced for a sample; the numbers appear in the text and HTML; names are escaped (no HTML injection); both parts contain the
 *   unsubscribe link; singular and plural wording is right.
 *
 * CONNECTS TO: src/jobs/runner.ts, src/jobs/digest.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { makeUnsubscribeToken, renderDigest, verifyUnsubscribeToken, type DigestInput } from "../../src/jobs/digest";
import { describeSchedule, isDue, latestSlot, nextRunAt, type Schedule } from "../../src/jobs/runner";

const WEEKLY: Extract<Schedule, { kind: "weekly" }> = { kind: "weekly", weekday: 1, hourUtc: 6 };
const DAILY: Extract<Schedule, { kind: "daily" }> = { kind: "daily", hourUtc: 1 };
const HOUR = 3_600_000;
const MINUTE = 60_000;

describe("job slots", () => {
  it("finds the latest weekly slot (Monday 06:00 UTC)", () => {
    assert.equal(latestSlot(WEEKLY, Date.UTC(2026, 11, 9, 12, 0, 0)), Date.UTC(2026, 11, 7, 6, 0, 0)); // Wednesday
    assert.equal(latestSlot(WEEKLY, Date.UTC(2026, 11, 7, 7, 0, 0)), Date.UTC(2026, 11, 7, 6, 0, 0)); // Monday after the slot
    assert.equal(latestSlot(WEEKLY, Date.UTC(2026, 11, 7, 5, 0, 0)), Date.UTC(2026, 10, 30, 6, 0, 0)); // Monday before the slot
  });

  it("finds the latest daily slot (01:00 UTC)", () => {
    assert.equal(latestSlot(DAILY, Date.UTC(2026, 11, 9, 12, 0, 0)), Date.UTC(2026, 11, 9, 1, 0, 0));
    assert.equal(latestSlot(DAILY, Date.UTC(2026, 11, 9, 0, 30, 0)), Date.UTC(2026, 11, 8, 1, 0, 0));
  });
});

describe("when a job is due", () => {
  it("is due when the last success is older than the latest slot, and not after", () => {
    const wednesday = Date.UTC(2026, 11, 9, 12, 0, 0);
    assert.equal(isDue(WEEKLY, Date.UTC(2026, 11, 1, 6, 5, 0), wednesday), true, "last ran a week ago");
    assert.equal(isDue(WEEKLY, Date.UTC(2026, 11, 7, 6, 5, 0), wednesday), false, "already ran this Monday");
  });

  it("does not run a never-run weekly job in the middle of the week, but does shortly after a slot", () => {
    assert.equal(isDue(WEEKLY, null, Date.UTC(2026, 11, 9, 12, 0, 0)), false);
    assert.equal(isDue(WEEKLY, null, Date.UTC(2026, 11, 7, 8, 0, 0)), true);
    assert.equal(isDue(DAILY, null, Date.UTC(2026, 11, 9, 12, 0, 0)), false);
    assert.equal(isDue(DAILY, null, Date.UTC(2026, 11, 9, 3, 30, 0)), true);
  });

  it("makes an interval job wait its interval", () => {
    const every60: Schedule = { kind: "interval", everyMinutes: 60 };
    const now = Date.UTC(2026, 11, 9, 12, 0, 0);
    assert.equal(isDue(every60, null, now), true);
    assert.equal(isDue(every60, now - 30 * MINUTE, now), false);
    assert.equal(isDue(every60, now - 61 * MINUTE, now), true);
  });

  it("works out the next run", () => {
    const wednesday = Date.UTC(2026, 11, 9, 12, 0, 0);
    assert.equal(nextRunAt(WEEKLY, Date.UTC(2026, 11, 7, 6, 5, 0), wednesday), Date.UTC(2026, 11, 14, 6, 0, 0));
    assert.equal(nextRunAt(WEEKLY, Date.UTC(2026, 11, 1, 6, 5, 0), wednesday), wednesday, "overdue means now");
    assert.equal(nextRunAt({ kind: "interval", everyMinutes: 60 }, wednesday - 10 * MINUTE, wednesday), wednesday + 50 * MINUTE);
  });

  it("describes schedules in words, with the Nairobi time", () => {
    assert.match(describeSchedule(WEEKLY), /Monday at 06:00 UTC \(09:00 Nairobi\)/);
    assert.match(describeSchedule(DAILY), /every day at 01:00 UTC/);
    assert.equal(describeSchedule({ kind: "interval", everyMinutes: 60 }), "every 1 hour(s)");
  });
});

describe("unsubscribe token", () => {
  const KEY = "0123456789abcdef".repeat(4);
  const OTHER_KEY = "fedcba9876543210".repeat(4);

  it("verifies for its own key and returns the member id", () => {
    const id = randomUUID();
    assert.equal(verifyUnsubscribeToken(makeUnsubscribeToken(id, KEY), KEY), id);
  });

  it("refuses a tampered, foreign-key, swapped-member or malformed token", () => {
    const id = randomUUID();
    const token = makeUnsubscribeToken(id, KEY);
    assert.equal(verifyUnsubscribeToken(token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA"), KEY), null, "tampered signature");
    assert.equal(verifyUnsubscribeToken(token, OTHER_KEY), null, "another key");
    const otherId = randomUUID();
    assert.equal(verifyUnsubscribeToken(`${otherId}.${token.slice(37)}`, KEY), null, "signature of someone else");
    for (const bad of ["", "abc", `${id}`, `${id}.`, `not-a-uuid-not-a-uuid-not-a-uuid-xx.sig`]) assert.equal(verifyUnsubscribeToken(bad, KEY), null, `"${bad}"`);
  });
});

describe("the weekly email", () => {
  const base: DigestInput = {
    name: "Amina",
    appUrl: "https://app.example.com/",
    unsubscribeUrl: "https://app.example.com/unsubscribe?token=abc",
    totals: { views: 0, opens: 0, likes: 0, comments: 0, reshares: 0, saves: 0, newFollowers: 0 },
    topMark: null,
    unread: 0,
  };

  it("is not sent when there is nothing to report, except as a forced sample", () => {
    assert.equal(renderDigest(base), null);
    const sample = renderDigest(base, { force: true });
    assert.ok(sample);
    assert.match(sample!.text, /Nothing new this week/);
  });

  it("reports the numbers in the text and in the HTML", () => {
    const email = renderDigest({ ...base, totals: { views: 120, opens: 14, likes: 9, comments: 2, reshares: 1, saves: 3, newFollowers: 1 }, topMark: { id: "m1", title: "Lake day" }, unread: 4 })!;
    for (const part of [email.text, email.html]) {
      assert.match(part, /120 times/);
      assert.match(part, /9 likes/);
      assert.match(part, /1 new follower\b/);
      assert.match(part, /Lake day/);
      assert.match(part, /4 unread/);
    }
    assert.match(email.text, /https:\/\/app\.example\.com\/insights/, "no double slash from the base address");
    assert.match(email.text, /https:\/\/app\.example\.com\/marks\/m1/);
  });

  it("uses singular wording for one", () => {
    const email = renderDigest({ ...base, totals: { ...base.totals, views: 1, opens: 1, likes: 1 } })!;
    assert.match(email.text, /shown 1 time and opened 1 time/);
    assert.match(email.text, /1 like,/);
  });

  it("escapes names and titles in the HTML (no HTML injection)", () => {
    const email = renderDigest({ ...base, name: "<b>x</b>", totals: { ...base.totals, likes: 1 }, topMark: { id: "m1", title: "<script>alert(1)</script>" } })!;
    assert.ok(!email.html.includes("<script>"));
    assert.ok(!email.html.includes("<b>x</b>"));
    assert.match(email.html, /&lt;script&gt;/);
  });

  it("always includes the unsubscribe link", () => {
    const email = renderDigest({ ...base, totals: { ...base.totals, likes: 2 } })!;
    assert.match(email.text, /unsubscribe\?token=abc/);
    assert.match(email.html, /unsubscribe\?token=abc/);
  });
});

// File: server/tests/unit/jobs.test.ts
// End of file