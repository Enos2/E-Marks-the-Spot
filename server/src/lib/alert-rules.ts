/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/alert-rules.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The PURE decision rules for operations alerts: given the current health numbers and what was already reported, which alerts must be sent now? No database, no network: fully unit-tested.
 *
 * DETAILED EXPLANATION:
 *   THE SIX ALERTS (each has a "cooldown" so the same problem does not repeat over and over):
 *     errors_spike      at least 10 NEW unexpected server errors since the previous check (about 10 minutes). Cooldown 30 minutes. The first check only records a baseline (no alert).
 *     emails_dead       one or more emails gave up (status dead). Cooldown 12 hours.
 *     emails_backlog    an email that is due has been waiting more than 30 minutes (the provider is down or the worker is not running). Cooldown 2 hours.
 *     payments_stuck    one or more payments pending for over an hour (a callback was lost). Cooldown 6 hours.
 *     listings_waiting  one or more business listings waiting for review for over 3 days. Cooldown 24 hours.
 *     jobs_failed       a background job's most recent run (within 24 hours) failed. Cooldown 6 hours.
 *   RECOVERY: when a problem is gone, its cooldown is cleared, so if it comes back it is reported at once.
 *   evaluateAlerts() returns the alerts to send and the new state to save. The state per alert is when it was last sent and the last value seen.
 *   The texts are plain words and contain NO personal data (only counts and job names).
 *
 * USED BY: jobs/ops-alerts.ts, tests/unit/alerts.test.ts.
 *
 * AI NOTE: Keep this file free of imports. Never put names, emails or other personal data in an alert text.
 */

export const ALERT_KEYS = ["errors_spike", "emails_dead", "emails_backlog", "payments_stuck", "listings_waiting", "jobs_failed"] as const;
export type AlertKey = (typeof ALERT_KEYS)[number];

export interface AlertMetrics {
  /** The total of all error occurrences recorded so far (sum of occurrences). */
  errorOccurrencesTotal: number;
  deadEmails: number;
  /** How long the oldest DUE email has been waiting, in seconds, or null when none is due. */
  oldestDueEmailSeconds: number | null;
  /** Payments pending for over an hour. */
  stuckPayments: number;
  /** Business listings waiting for review for over 3 days. */
  listingsWaiting: number;
  /** Names of jobs whose most recent run (within 24 hours) failed. */
  failedJobs: string[];
}

export interface AlertState {
  /** Milliseconds since 1970, or null when never sent (or cleared after recovery). */
  lastSentAt: number | null;
  lastValue: number | null;
}

export type AlertStates = Record<AlertKey, AlertState>;

export interface AlertToSend {
  key: AlertKey;
  title: string;
  body: string;
  value: number;
}

const MINUTE = 60_000;
const HOUR = 3_600_000;

export const COOLDOWN_MS: Record<AlertKey, number> = {
  errors_spike: 30 * MINUTE,
  emails_dead: 12 * HOUR,
  emails_backlog: 2 * HOUR,
  payments_stuck: 6 * HOUR,
  listings_waiting: 24 * HOUR,
  jobs_failed: 6 * HOUR,
};

export const SPIKE_THRESHOLD = 10;
export const BACKLOG_SECONDS = 30 * 60;

export function emptyStates(): AlertStates {
  return Object.fromEntries(ALERT_KEYS.map((key) => [key, { lastSentAt: null, lastValue: null }])) as AlertStates;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function evaluateAlerts(metrics: AlertMetrics, previous: AlertStates, now: number): { alerts: AlertToSend[]; next: AlertStates } {
  const next: AlertStates = emptyStates();
  for (const key of ALERT_KEYS) next[key] = { ...previous[key] };
  const alerts: AlertToSend[] = [];

  const due = (key: AlertKey): boolean => previous[key].lastSentAt === null || now - previous[key].lastSentAt >= COOLDOWN_MS[key];
  const send = (key: AlertKey, title: string, body: string, value: number): void => {
    alerts.push({ key, title, body, value });
    next[key] = { lastSentAt: now, lastValue: value };
  };
  const recover = (key: AlertKey): void => {
    next[key] = { lastSentAt: null, lastValue: 0 };
  };

  // 1. Error spike: compare with the total seen at the previous check.
  const before = previous.errors_spike.lastValue;
  const total = metrics.errorOccurrencesTotal;
  const delta = before === null || total < before ? 0 : total - before;
  if (delta >= SPIKE_THRESHOLD && due("errors_spike")) {
    send("errors_spike", "Server errors are spiking", `${plural(delta, "new unexpected error", "new unexpected errors")} in the last few minutes. Open Admin, Operations to see what is failing.`, delta);
  }
  next.errors_spike.lastValue = total; // always keep the baseline current

  // 2. Dead emails.
  if (metrics.deadEmails > 0) {
    if (due("emails_dead")) send("emails_dead", "Some emails gave up", `${plural(metrics.deadEmails, "email has", "emails have")} given up after too many tries. Open Admin, Operations to retry or cancel them.`, metrics.deadEmails);
  } else recover("emails_dead");

  // 3. Email backlog.
  const oldest = metrics.oldestDueEmailSeconds;
  if (oldest !== null && oldest > BACKLOG_SECONDS) {
    if (due("emails_backlog")) send("emails_backlog", "Emails are not going out", `An email has been waiting to be sent for ${Math.round(oldest / 60)} minutes. The email provider may be down, or the email worker is not running.`, Math.round(oldest / 60));
  } else recover("emails_backlog");

  // 4. Stuck payments.
  if (metrics.stuckPayments > 0) {
    if (due("payments_stuck")) send("payments_stuck", "Payments are waiting", `${plural(metrics.stuckPayments, "payment has", "payments have")} been pending for over an hour. Open Admin, Payments and press Reconcile.`, metrics.stuckPayments);
  } else recover("payments_stuck");

  // 5. Listings waiting for review.
  if (metrics.listingsWaiting > 0) {
    if (due("listings_waiting")) send("listings_waiting", "Listings are waiting for review", `${plural(metrics.listingsWaiting, "business listing has", "business listings have")} waited over 3 days. Open Admin, Businesses.`, metrics.listingsWaiting);
  } else recover("listings_waiting");

  // 6. Failed jobs.
  if (metrics.failedJobs.length > 0) {
    if (due("jobs_failed")) send("jobs_failed", "A background job failed", `The latest run of ${metrics.failedJobs.slice(0, 5).join(", ")} failed. Open Admin, Settings, Background jobs to see the error and run it again.`, metrics.failedJobs.length);
  } else recover("jobs_failed");

  return { alerts, next };
}

// File: server/src/lib/alert-rules.ts
// End of file