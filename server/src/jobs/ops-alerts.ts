/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/jobs/ops-alerts.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The operations alert job: every 10 minutes it measures the health of the server, asks the rules (lib/alert-rules.ts) what must be reported, and tells the admins.
 *
 * DETAILED EXPLANATION:
 *   1. MEASURE (collectMetrics): the total of recorded error occurrences, dead emails, how long the oldest DUE email has been waiting, payments pending over an hour, business listings waiting over
 *      3 days, and background jobs whose latest run (within 24 hours) failed. Counts only: nothing personal.
 *   2. DECIDE: evaluateAlerts() compares with the saved state (table ops_alert_state) and returns the alerts to send, honouring each alert's cooldown.
 *   3. TELL: every ACTIVE admin and super admin gets an in-app notification of type "admin.alert" (types starting with admin. are always delivered and cannot be switched off), plus an email
 *      (through the email queue, so it is retried) when their email address is verified. The email links to the right admin screen.
 *   4. SAVE the new state. If there is nobody to tell, the problem is logged and still recorded.
 *   `onlyUserIds` limits who is told (used by the tests so that a test never alerts real admins).
 *
 * CONNECTS TO: lib/alert-rules.ts, lib/notify.ts, lib/outbox.ts, jobs/jobs.ts (the "ops-alerts" job), db tables ops_alert_state (migration 013), error_events, email_outbox, payments, businesses, job_runs.
 *
 * AI NOTE: Never put names, emails or other personal data in an alert. Alerts to admins are in-app AND email: keep both channels.
 */
import { env, logger } from "../config/config";
import { query } from "../db/database";
import { ALERT_KEYS, emptyStates, evaluateAlerts, type AlertKey, type AlertMetrics, type AlertStates } from "../lib/alert-rules";
import { notifyUser } from "../lib/notify";
import { queueEmail } from "../lib/outbox";

const SCREEN: Record<AlertKey, string> = {
  errors_spike: "/admin/operations",
  emails_dead: "/admin/operations",
  emails_backlog: "/admin/operations",
  payments_stuck: "/admin/payments",
  listings_waiting: "/admin/businesses",
  jobs_failed: "/admin/settings",
};

export async function collectMetrics(): Promise<AlertMetrics> {
  const counts = await query<{ errors_total: number; dead_emails: number; oldest_due: number | null; stuck_payments: number; listings_waiting: number }>(
    `SELECT
       (SELECT COALESCE(sum(occurrences), 0)::float8 FROM error_events) AS errors_total,
       (SELECT count(*)::int FROM email_outbox WHERE status = 'dead') AS dead_emails,
       (SELECT extract(epoch FROM now() - min(next_attempt_at))::int FROM email_outbox WHERE status = 'queued' AND next_attempt_at <= now()) AS oldest_due,
       (SELECT count(*)::int FROM payments WHERE status = 'pending' AND created_at < now() - interval '1 hour') AS stuck_payments,
       (SELECT count(*)::int FROM businesses WHERE status = 'pending' AND created_at < now() - interval '3 days') AS listings_waiting`,
  );
  const failed = await query<{ name: string }>(
    `SELECT name FROM (
       SELECT DISTINCT ON (name) name, status FROM job_runs
        WHERE started_at > now() - interval '24 hours' AND status <> 'running' ORDER BY name, started_at DESC
     ) latest WHERE status = 'failed'`,
  );
  const row = counts.rows[0]!;
  return {
    errorOccurrencesTotal: Number(row.errors_total),
    deadEmails: row.dead_emails,
    oldestDueEmailSeconds: row.oldest_due,
    stuckPayments: row.stuck_payments,
    listingsWaiting: row.listings_waiting,
    failedJobs: failed.rows.map((r) => r.name),
  };
}

async function loadStates(): Promise<AlertStates> {
  const states = emptyStates();
  const result = await query<{ key: string; last_sent_at: Date | null; last_value: number | null }>("SELECT key, last_sent_at, last_value::float8 AS last_value FROM ops_alert_state");
  for (const row of result.rows) {
    if ((ALERT_KEYS as readonly string[]).includes(row.key)) {
      states[row.key as AlertKey] = { lastSentAt: row.last_sent_at ? new Date(row.last_sent_at).getTime() : null, lastValue: row.last_value === null ? null : Number(row.last_value) };
    }
  }
  return states;
}

async function saveStates(states: AlertStates): Promise<void> {
  for (const key of ALERT_KEYS) {
    const state = states[key];
    await query(
      `INSERT INTO ops_alert_state (key, last_sent_at, last_value) VALUES ($1, $2::timestamptz, $3::bigint)
       ON CONFLICT (key) DO UPDATE SET last_sent_at = EXCLUDED.last_sent_at, last_value = EXCLUDED.last_value`,
      [key, state.lastSentAt === null ? null : new Date(state.lastSentAt).toISOString(), state.lastValue === null ? null : Math.round(state.lastValue)],
    );
  }
}

interface Recipient {
  id: string;
  email: string;
  verified: boolean;
}

async function adminRecipients(onlyUserIds?: string[]): Promise<Recipient[]> {
  const result = await query<{ id: string; email: string; verified: boolean }>(
    `SELECT u.id, u.email::text AS email, (u.email_verified_at IS NOT NULL) AS verified
       FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name IN ('admin', 'super_admin') AND u.status = 'active'
        AND ($1::uuid[] IS NULL OR u.id = ANY($1::uuid[]))`,
    [onlyUserIds ?? null],
  );
  return result.rows;
}

export async function runOpsAlerts(options: { onlyUserIds?: string[]; now?: Date } = {}): Promise<{ sent: AlertKey[]; recipients: number }> {
  const now = (options.now ?? new Date()).getTime();
  const metrics = await collectMetrics();
  const evaluation = evaluateAlerts(metrics, await loadStates(), now);
  const recipients = evaluation.alerts.length > 0 ? await adminRecipients(options.onlyUserIds) : [];

  if (evaluation.alerts.length > 0 && recipients.length === 0) {
    logger.warn({ alerts: evaluation.alerts.map((a) => a.key) }, "Operations alerts were raised but there is no active admin to tell");
  }

  const base = env.APP_BASE_URL.replace(/\/$/, "");
  for (const alert of evaluation.alerts) {
    for (const recipient of recipients) {
      try {
        await notifyUser(recipient.id, { type: "admin.alert", title: alert.title, body: alert.body, data: { key: alert.key }, push: true });
        if (recipient.verified) {
          await queueEmail({
            userId: recipient.id,
            kind: "ops-alert",
            to: recipient.email,
            subject: `E Marks the Spot alert: ${alert.title}`,
            text: `${alert.body}\n\nOpen: ${base}${SCREEN[alert.key]}\n\nYou get this because you are an admin of E Marks the Spot. The same alert is not repeated until its cooldown has passed.`,
          });
        }
      } catch (err) {
        logger.warn({ err, alert: alert.key }, "Could not deliver an operations alert to one admin");
      }
    }
  }

  await saveStates(evaluation.next);
  return { sent: evaluation.alerts.map((a) => a.key), recipients: recipients.length };
}

// File: server/src/jobs/ops-alerts.ts
// End of file