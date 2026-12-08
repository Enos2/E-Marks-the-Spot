/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/jobs/jobs.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The list of background jobs of E Marks the Spot and what each one does.
 *
 * DETAILED EXPLANATION:
 *   feed-rollup    every hour. Adds the COMPLETE days of the hourly feed counters (mark_feed_hourly) into permanent daily totals (mark_feed_daily), using Africa/Nairobi days. A day counts as
 *                  complete 2 hours after local midnight (a grace period for late reports). Rows are only ever INSERTED if missing (ON CONFLICT DO NOTHING), so running it twice, or again after
 *                  a crash, never double counts. Creator Insights reads these daily totals for the older part of a long period.
 *   feed-cleanup   every day at 01:00 UTC. Deletes hourly counters older than 15 days that are already rolled up, any hourly counter older than 30 days, daily totals older than 400 days,
 *                  and job history older than 60 days.
 *   weekly-digest  every Monday 06:00 UTC (09:00 Nairobi). Sends the opt-in weekly email summary to at most 300 members per run (see jobs/digest.ts).
 *   The general maintenance job (expired tokens, trash, stale help alerts ...) still runs from server.ts every hour; it was not changed.
 *
 * CONNECTS TO: jobs/runner.ts (JobDefinition), jobs/digest.ts, db tables mark_feed_hourly (migration 008), mark_feed_daily and job_runs (migration 009).
 *
 * AI NOTE: Every job must be idempotent. Add a new job by adding one entry to JOBS (it appears in the admin Jobs panel by itself).
 */
import { query } from "../db/database";
import { sendDigests } from "./digest";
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
    name: "weekly-digest",
    title: "Weekly email summary",
    description: "Emails the opt-in weekly summary (how your marks did) to members who turned it on. Skips members with nothing to report.",
    schedule: { kind: "weekly", weekday: 1, hourUtc: 6 },
    run: async () => ({ ...(await sendDigests(300)) }),
  },
];

export const getJob = (name: string): JobDefinition | undefined => JOBS.find((job) => job.name === name);

// File: server/src/jobs/jobs.ts
// End of file