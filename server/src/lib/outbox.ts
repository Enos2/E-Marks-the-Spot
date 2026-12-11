/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/outbox.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The email retry queue: emails that must not be lost (payment receipts, the weekly summary) are saved first and sent by a worker that retries failures with growing waits.
 *
 * DETAILED EXPLANATION:
 *   queueEmail()      saves an email in the outbox (status "queued"). Sending happens shortly after, by the worker (every 30 seconds) or by processOutbox().
 *   processOutbox()   CLAIMS up to N due emails in ONE statement using FOR UPDATE SKIP LOCKED, so two server instances never send the same email. It sends each through lib/mailer.ts
 *                     (deliverEmail), then: success -> status "sent", and the text and HTML are WIPED (data minimisation); a temporary failure (network, 429, 5xx) -> back to "queued" with the next
 *                     try in 2, 10, 30, 120 and 480 minutes; a permanent failure (the provider says the address or message is wrong, 4xx) or the 6th failed try -> status "dead". A message stuck in
 *                     "sending" for 10 minutes (the server crashed) is put back in the queue.
 *   THE WORKER        startOutboxWorker() / stopOutboxWorker() (called from server.ts, skipped in tests) run processOutbox() every 30 seconds, never two at once in one process.
 *   ADMIN HELPERS     outboxStats(), listDeadEmails(), retryDeadEmail() (needs the text, so only "dead" ones), cancelEmail() (wipes the text). Recipients are shown MASKED (j***@example.com).
 *   Emails that need to be immediate and cannot wait (sign-up verification, password reset, help alerts) still use sendEmail() directly and are not queued.
 *
 * CONNECTS TO: lib/mailer.ts (deliverEmail), db table email_outbox (migration 011), jobs/digest.ts, payments/service.ts, modules/admin/admin-ops.ts, jobs/jobs.ts (retention).
 *
 * AI NOTE: Never log the body of an email. Keep the claim query (SKIP LOCKED) and the wipe of bodies after sending. processOutbox() takes the deliver function as a parameter only so tests can fake it.
 */
import { logger } from "../config/config";
import { query } from "../db/database";
import { deliverEmail, type DeliveryResult, type EmailMessage } from "./mailer";

export const MAX_ATTEMPTS = 6;
const BACKOFF_MINUTES = [2, 10, 30, 120, 480];

/** Minutes to wait before the next try, after `attempts` tries have failed (1 = the first failure). */
export function backoffMinutes(attempts: number): number {
  const index = Math.min(Math.max(Math.floor(attempts), 1), BACKOFF_MINUTES.length) - 1;
  return BACKOFF_MINUTES[index]!;
}

/** "jane@example.com" -> "j***@example.com" */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

export interface QueueInput {
  userId?: string | null;
  kind: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
}

export async function queueEmail(input: QueueInput): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO email_outbox (user_id, kind, to_email, subject, text_body, html_body, headers)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) RETURNING id::text AS id`,
    [input.userId ?? null, input.kind.slice(0, 40), input.to, input.subject.slice(0, 300), input.text, input.html ?? null, JSON.stringify(input.headers ?? {})],
  );
  return result.rows[0]!.id;
}

/* ------------------------------------------------------------------ */
/* Sending                                                              */
/* ------------------------------------------------------------------ */

type Deliver = (message: EmailMessage) => Promise<DeliveryResult>;

interface Claimed {
  id: string;
  to_email: string;
  subject: string;
  text_body: string;
  html_body: string | null;
  headers: Record<string, string>;
  attempts: number;
}

export interface ProcessSummary {
  claimed: number;
  sent: number;
  retried: number;
  dead: number;
}

export async function processOutbox(limit = 20, deliver: Deliver = deliverEmail): Promise<ProcessSummary> {
  // A message stuck in "sending" (the server crashed in the middle) goes back in the queue.
  await query("UPDATE email_outbox SET status = 'queued' WHERE status = 'sending' AND updated_at < now() - interval '10 minutes'");

  const claimed = await query<Claimed>(
    `UPDATE email_outbox SET status = 'sending', attempts = attempts + 1
      WHERE id IN (
        SELECT id FROM email_outbox
         WHERE status = 'queued' AND next_attempt_at <= now()
         ORDER BY next_attempt_at, id LIMIT $1
         FOR UPDATE SKIP LOCKED
      )
      RETURNING id::text AS id, to_email, subject, text_body, html_body, headers, attempts`,
    [Math.min(Math.max(limit, 1), 100)],
  );

  const summary: ProcessSummary = { claimed: claimed.rows.length, sent: 0, retried: 0, dead: 0 };
  for (const row of claimed.rows) {
    let result: DeliveryResult;
    try {
      result = await deliver({
        to: row.to_email,
        subject: row.subject,
        text: row.text_body,
        ...(row.html_body ? { html: row.html_body } : {}),
        headers: row.headers,
      });
    } catch {
      result = { ok: false, permanent: false, error: "Unexpected error while sending" };
    }

    if (result.ok) {
      await query("UPDATE email_outbox SET status = 'sent', sent_at = now(), text_body = '', html_body = NULL, last_error = NULL WHERE id = $1::bigint", [row.id]);
      summary.sent += 1;
    } else if (result.permanent || row.attempts >= MAX_ATTEMPTS) {
      await query("UPDATE email_outbox SET status = 'dead', last_error = $2 WHERE id = $1::bigint", [row.id, (result.error ?? "Failed").slice(0, 300)]);
      summary.dead += 1;
      logger.warn({ outboxId: row.id, attempts: row.attempts }, "An email gave up and is now dead");
    } else {
      await query(
        "UPDATE email_outbox SET status = 'queued', next_attempt_at = now() + make_interval(mins => $3::int), last_error = $2 WHERE id = $1::bigint",
        [row.id, (result.error ?? "Failed").slice(0, 300), backoffMinutes(row.attempts)],
      );
      summary.retried += 1;
    }
  }
  return summary;
}

/* ------------------------------------------------------------------ */
/* The worker                                                           */
/* ------------------------------------------------------------------ */

let workerTimer: NodeJS.Timeout | null = null;
let firstTimer: NodeJS.Timeout | null = null;
let busy = false;

export function startOutboxWorker(): void {
  if (workerTimer) return;
  const tick = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      await processOutbox(20);
    } catch (err) {
      logger.error({ err }, "The email worker failed");
    } finally {
      busy = false;
    }
  };
  firstTimer = setTimeout(() => void tick(), 20_000);
  workerTimer = setInterval(() => void tick(), 30_000);
  firstTimer.unref();
  workerTimer.unref();
}

export function stopOutboxWorker(): void {
  if (firstTimer) clearTimeout(firstTimer);
  if (workerTimer) clearInterval(workerTimer);
  firstTimer = null;
  workerTimer = null;
}

/* ------------------------------------------------------------------ */
/* For the admin panel                                                  */
/* ------------------------------------------------------------------ */

export interface OutboxStats {
  queued: number;
  retrying: number;
  sending: number;
  dead: number;
  sentLast24h: number;
  oldestQueuedSeconds: number | null;
}

export async function outboxStats(): Promise<OutboxStats> {
  const result = await query<{ queued: number; retrying: number; sending: number; dead: number; sent24: number; oldest: number | null }>(
    `SELECT
       (SELECT count(*)::int FROM email_outbox WHERE status = 'queued') AS queued,
       (SELECT count(*)::int FROM email_outbox WHERE status = 'queued' AND attempts > 0) AS retrying,
       (SELECT count(*)::int FROM email_outbox WHERE status = 'sending') AS sending,
       (SELECT count(*)::int FROM email_outbox WHERE status = 'dead') AS dead,
       (SELECT count(*)::int FROM email_outbox WHERE status = 'sent' AND sent_at > now() - interval '24 hours') AS sent24,
       (SELECT extract(epoch FROM now() - min(created_at))::int FROM email_outbox WHERE status = 'queued') AS oldest`,
  );
  const row = result.rows[0]!;
  return { queued: row.queued, retrying: row.retrying, sending: row.sending, dead: row.dead, sentLast24h: row.sent24, oldestQueuedSeconds: row.oldest };
}

export interface DeadEmail {
  id: string;
  kind: string;
  to: string;
  subject: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export async function listDeadEmails(limit = 50): Promise<DeadEmail[]> {
  const result = await query<{ id: string; kind: string; to_email: string; subject: string; attempts: number; last_error: string | null; created_at: Date }>(
    "SELECT id::text AS id, kind, to_email, subject, attempts, last_error, created_at FROM email_outbox WHERE status = 'dead' ORDER BY created_at DESC LIMIT $1",
    [Math.min(Math.max(limit, 1), 100)],
  );
  return result.rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    to: maskEmail(r.to_email),
    subject: r.subject,
    attempts: r.attempts,
    lastError: r.last_error,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

/** Puts a DEAD email back in the queue (its text is still there). Returns false when it cannot be retried. */
export async function retryDeadEmail(id: string): Promise<boolean> {
  const result = await query(
    "UPDATE email_outbox SET status = 'queued', attempts = 0, next_attempt_at = now(), last_error = NULL WHERE id = $1::bigint AND status = 'dead' AND text_body <> ''",
    [id],
  );
  return (result.rowCount ?? 0) > 0;
}

/** Drops a queued or dead email and wipes its text. */
export async function cancelEmail(id: string): Promise<boolean> {
  const result = await query(
    "UPDATE email_outbox SET status = 'cancelled', text_body = '', html_body = NULL WHERE id = $1::bigint AND status IN ('queued', 'dead')",
    [id],
  );
  return (result.rowCount ?? 0) > 0;
}

// File: server/src/lib/outbox.ts
// End of file