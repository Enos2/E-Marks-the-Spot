/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/alerts.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Unit tests (no database) for the operations alert rules: when an alert is raised, the cooldowns, recovery, and that the texts contain only plain words and counts.
 *
 * DETAILED EXPLANATION:
 *   - Nothing is sent when everything is calm; the first check only records the error baseline.
 *   - A spike needs 10 or more NEW errors since the previous check (9 is not enough); the baseline moves on; a drop in the total (old errors cleaned up) never causes an alert.
 *   - Dead emails, an email backlog over 30 minutes, stuck payments, waiting listings and failed jobs are each reported.
 *   - The same problem is not repeated inside its cooldown, is repeated after it, and a problem that goes away and comes back is reported at once.
 *   - The texts contain counts and job names but no @ (no email addresses).
 *
 * CONNECTS TO: src/lib/alert-rules.ts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COOLDOWN_MS, emptyStates, evaluateAlerts, type AlertMetrics } from "../../src/lib/alert-rules";

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const calm: AlertMetrics = { errorOccurrencesTotal: 100, deadEmails: 0, oldestDueEmailSeconds: null, stuckPayments: 0, listingsWaiting: 0, failedJobs: [] };
const keys = (m: AlertMetrics, s = emptyStates(), now = NOW) => evaluateAlerts(m, s, now).alerts.map((a) => a.key);

describe("alert rules", () => {
  it("sends nothing when everything is calm, and records the error baseline", () => {
    const r = evaluateAlerts(calm, emptyStates(), NOW);
    assert.deepEqual(r.alerts, []);
    assert.equal(r.next.errors_spike.lastValue, 100);
  });

  it("the first check never reports a spike (no baseline yet)", () => {
    assert.deepEqual(keys({ ...calm, errorOccurrencesTotal: 5000 }), []);
  });

  it("reports a spike of 10 or more new errors, but not 9", () => {
    const base = evaluateAlerts(calm, emptyStates(), NOW).next;
    assert.deepEqual(keys({ ...calm, errorOccurrencesTotal: 109 }, base, NOW + 600_000), []);
    const r = evaluateAlerts({ ...calm, errorOccurrencesTotal: 110 }, base, NOW + 600_000);
    assert.deepEqual(r.alerts.map((a) => a.key), ["errors_spike"]);
    assert.equal(r.alerts[0]!.value, 10);
    assert.equal(r.next.errors_spike.lastValue, 110, "the baseline moves on");
  });

  it("respects the cooldown of a spike, then reports again", () => {
    const base = evaluateAlerts(calm, emptyStates(), NOW).next;
    const first = evaluateAlerts({ ...calm, errorOccurrencesTotal: 150 }, base, NOW + 600_000);
    const quiet = evaluateAlerts({ ...calm, errorOccurrencesTotal: 200 }, first.next, NOW + 1_200_000);
    assert.deepEqual(quiet.alerts, [], "10 minutes later is inside the 30 minute cooldown");
    const later = evaluateAlerts({ ...calm, errorOccurrencesTotal: 260 }, quiet.next, NOW + 600_000 + COOLDOWN_MS.errors_spike);
    assert.deepEqual(later.alerts.map((a) => a.key), ["errors_spike"]);
  });

  it("handles error rows being deleted (total goes down) without a false alert", () => {
    const base = evaluateAlerts({ ...calm, errorOccurrencesTotal: 500 }, emptyStates(), NOW).next;
    const r = evaluateAlerts({ ...calm, errorOccurrencesTotal: 20 }, base, NOW + 600_000);
    assert.deepEqual(r.alerts, []);
    assert.equal(r.next.errors_spike.lastValue, 20);
  });

  it("reports dead emails, a backlog, stuck payments, waiting listings and failed jobs", () => {
    const sick: AlertMetrics = { ...calm, deadEmails: 2, oldestDueEmailSeconds: 40 * 60, stuckPayments: 1, listingsWaiting: 3, failedJobs: ["weekly-digest"] };
    assert.deepEqual(keys(sick).sort(), ["emails_backlog", "emails_dead", "jobs_failed", "listings_waiting", "payments_stuck"]);
  });

  it("does not report a backlog of 30 minutes or less, or when nothing is due", () => {
    assert.deepEqual(keys({ ...calm, oldestDueEmailSeconds: 30 * 60 }), []);
    assert.deepEqual(keys({ ...calm, oldestDueEmailSeconds: null }), []);
  });

  it("does not repeat inside the cooldown, repeats after it, and clears the cooldown on recovery", () => {
    const sick: AlertMetrics = { ...calm, stuckPayments: 2 };
    const first = evaluateAlerts(sick, emptyStates(), NOW);
    assert.equal(first.alerts.length, 1);
    assert.deepEqual(evaluateAlerts(sick, first.next, NOW + COOLDOWN_MS.payments_stuck - 1).alerts, []);
    assert.equal(evaluateAlerts(sick, first.next, NOW + COOLDOWN_MS.payments_stuck).alerts.length, 1);
    const healed = evaluateAlerts(calm, first.next, NOW + 60_000);
    assert.equal(healed.next.payments_stuck.lastSentAt, null);
    assert.equal(evaluateAlerts(sick, healed.next, NOW + 120_000).alerts.length, 1, "a problem that returns is reported at once");
  });

  it("uses plain words with counts only", () => {
    const text = evaluateAlerts({ ...calm, deadEmails: 1, stuckPayments: 3, failedJobs: ["feed-rollup", "weekly-digest"] }, emptyStates(), NOW)
      .alerts.map((a) => `${a.title} ${a.body}`)
      .join(" ");
    assert.match(text, /1 email has given up/);
    assert.match(text, /3 payments have been pending/);
    assert.match(text, /feed-rollup, weekly-digest/);
    assert.ok(!/@/.test(text));
  });
});

// File: server/tests/unit/alerts.test.ts
// End of file