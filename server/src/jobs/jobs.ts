/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/jobs/jobs.ts
 * STATUS: UPDATED FILE - adds the "media-garbage" job (every 15 minutes): deletes picture files from the cloud when nothing points to them any more.
 *
 * PURPOSE:
 *   The list of background jobs of E Marks the Spot and what each one does.
 *
 * DETAILED EXPLANATION:
 *   feed-rollup     every hour. Adds the COMPLETE days of the hourly feed counters (mark_feed_hourly) into permanent daily totals (mark_feed_daily), using Africa/Nairobi days. A day counts as
 *                   complete 2 hours after local midnight (a grace period for late reports). Rows are only ever INSERTED if missing (ON CONFLICT DO NOTHING), so running it twice, or again after
 *                   a crash, never double counts. Creator Insights reads these daily totals for the older part of a long period.
 *   feed-cleanup    every day at 01:00 UTC. Deletes hourly counters older than 15 days that are already rolled up, any hourly counter older than 30 days, daily totals older than 400 days,
 *                   and job history older than 60 days.
 *   outbox-cleanup  every day at 02:00 UTC. Deletes SENT emails older than 7 days and dead or cancelled emails older than 30 days from the email queue (their text was wiped when they were sent).
 *   error-cleanup   every day at 02:00 UTC. Deletes resolved and ignored errors not seen for 30 days, and open errors not seen for 90 days, from the error tracker.
 *   ops-alerts      every 10 minutes. Measures error spikes, dead or stuck emails, stuck payments, business listings waiting and failed jobs, and tells the admins (in the app and by email),
 *                   with cooldowns (see jobs/ops-alerts.ts and lib/alert-rules.ts).
 *   media-garbage   every 15 minutes. Deletes picture files from the cloud (Cloudinary) for marks, photos and business pictures that were deleted (including with an account), see jobs/media-garbage.ts.
 *   weekly-digest   every Monday 06:00 UTC (09:00 Nairobi). Queues the opt-in weekly email summary for at most 300 members per run (see jobs/digest.ts); the email worker sends it.
 *   The general maintenance job (expired tokens, trash, stale help alerts ...) still runs from server.ts every hour; it was not changed. Sending queued emails is done by the email worker
 *   (lib/outbox.ts, every 30 seconds), not by this list.
 *
 * CONNECTS TO: jobs/runner.ts (JobDefinition), jobs/digest.ts, jobs/ops-alerts.ts, jobs/media-garbage.ts, db tables mark_feed_hourly (migration 008), mark_feed_daily and job_runs (migration 009),
 *   email_outbox and error_events (migration 011), media_garbage (migration 016).
 *
 * AI NOTE: Every job must be idempotent. Add a new job by adding one entry to JOBS (it appears in the admin Jobs panel by itself).
 */
import { query } from "../db/database";
import { sendDigests } from "./digest";
import { runMediaGarbage } from "./media-garbage";
import { runOpsAlerts } from "./ops-alerts";
import type { JobDefinition } from "./runner";

export const JOBS_TZ = "Africa/Nairobi";

export const JOBS: JobDefinition[] = [
  {
    name: "feed-rollup",
    title: "Roll up feed counters",
    description: "Adds each finished day of the hourly 'shown / opened' counters into permanent daily totals, so Insights keeps its history.",
    schedule: { kind: "interval", everyMinutes: 60 },
    run: async () => {
      const result = await query(
        `INSERT INTO mark_feed_daily (mark_id, day, impressions, opens)
         SELECT h.mark_id, (h.hour AT TIME ZONE $1::text)::date, sum(h.impressions)::int, sum(h.opens)::int
           FROM mark_feed_hourly h
          WHERE h.hour < (date_trunc('day', (now() - interval '2 hours') AT TIME ZONE $1::text) AT TIME ZONE $1::text)
          GROUP BY h.mark_id, 2
         ON CONFLICT (mark_id, day) DO NOTHING`,
        [JOBS_TZ],
      );
      return { dailyRowsAdded: result.rowCount ?? 0 };
    },
  },
  {
    name: "feed-cleanup",
    title: "Clean up old counters and job history",
    description: "Deletes hourly counters that are already rolled up (or very old), daily totals older than 400 days and job history older than 60 days.",
    schedule: { kind: "daily", hourUtc: 1 },
    run: async () => {
      const rolledUp = await query(
        `DELETE FROM mark_feed_hourly h
          WHERE h.hour < now() - interval '15 days'
            AND EXISTS (SELECT 1 FROM mark_feed_daily d WHERE d.mark_id = h.mark_id AND d.day = (h.hour AT TIME ZONE $1::text)::date)`,
        [JOBS_TZ],
      );
      const veryOld = await query("DELETE FROM mark_feed_hourly WHERE hour < now() - interval '30 days'");
      const daily = await query("DELETE FROM mark_feed_daily WHERE day < (now() AT TIME ZONE $1::text)::date - 400", [JOBS_TZ]);
      const history = await query("DELETE FROM job_runs WHERE started_at < now() - interval '60 days' AND status <> 'running'");
      return {
        hourlyRolledUpDeleted: rolledUp.rowCount ?? 0,
        hourlyVeryOldDeleted: veryOld.rowCount ?? 0,
        dailyDeleted: daily.rowCount ?? 0,
        jobHistoryDeleted: history.rowCount ?? 0,
      };
    },
  },
  {
    name: "outbox-cleanup",
    title: "Clean up the email queue",
    description: "Deletes sent emails older than 7 days and dead or cancelled emails older than 30 days.",
    schedule: { kind: "daily", hourUtc: 2 },
    run: async () => {
      const sent = await query("DELETE FROM email_outbox WHERE status = 'sent' AND sent_at < now() - interval '7 days'");
      const gone = await query("DELETE FROM email_outbox WHERE status IN ('dead', 'cancelled') AND created_at < now() - interval '30 days'");
      return { sentDeleted: sent.rowCount ?? 0, deadOrCancelledDeleted: gone.rowCount ?? 0 };
    },
  },
  {
    name: "error-cleanup",
    title: "Clean up old errors",
    description: "Deletes resolved and ignored errors not seen for 30 days, and open errors not seen for 90 days.",
    schedule: { kind: "daily", hourUtc: 2 },
    run: async () => {
      const closed = await query("DELETE FROM error_events WHERE status IN ('resolved', 'ignored') AND last_seen < now() - interval '30 days'");
      const stale = await query("DELETE FROM error_events WHERE status = 'open' AND last_seen < now() - interval '90 days'");
      return { closedDeleted: closed.rowCount ?? 0, staleOpenDeleted: stale.rowCount ?? 0 };
    },
  },
  {
    name: "ops-alerts",
    title: "Operations alerts",
    description: "Every 10 minutes: checks for error spikes, dead or stuck emails, stuck payments, business listings waiting too long and failed jobs, and tells the admins in the app and by email (with cooldowns).",
    schedule: { kind: "interval", everyMinutes: 10 },
    run: async () => {
      const result = await runOpsAlerts();
      return { alertsSent: result.sent, recipients: result.recipients };
    },
  },
  {
    name: "media-garbage",
    title: "Delete orphaned pictures from the cloud",
    description: "Every 15 minutes: deletes picture files from Cloudinary when the mark, photo, listing or account they belonged to was deleted. Files still in use are never touched.",
    schedule: { kind: "interval", everyMinutes: 15 },
    run: async () => ({ ...(await runMediaGarbage(50)) }),
  },
  {
    name: "weekly-digest",
    title: "Weekly email summary",
    description: "Queues the opt-in weekly summary (how your marks did) for members who turned it on. Skips members with nothing to report. The email worker sends it.",
    schedule: { kind: "weekly", weekday: 1, hourUtc: 6 },
    run: async () => ({ ...(await sendDigests(300)) }),
  },
];

export const getJob = (name: string): JobDefinition | undefined => JOBS.find((job) => job.name === name);

// File: server/src/jobs/jobs.ts
// End of file