/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/jobs/runner.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The background job runner: decides WHEN scheduled jobs are due, runs each one safely (only one copy at a time across all server instances), and records what happened.
 *
 * DETAILED EXPLANATION:
 *   SCHEDULES: "interval" (every N minutes), "daily" (at an hour, UTC) or "weekly" (a weekday and an hour, UTC; 0 = Sunday). Nairobi is UTC+3 all year.
 *   isDue(): a job is due when its last SUCCESSFUL run is older than the most recent scheduled moment ("slot"). A daily or weekly job that has never run becomes due only within 3 hours after
 *   a slot, so deploying on a Wednesday does not fire the Monday job at once. After downtime a missed slot is caught up once. These time functions are pure and unit-tested.
 *   THE LOCK: runJob() first writes a job_runs row with status 'running'. A unique partial index allows only one such row per job name, so a second instance (or a second click on "Run now")
 *   gets "already running" instead of a duplicate run. This works behind a connection pooler. A 'running' row older than 30 minutes is treated as abandoned (the server crashed) and marked failed.
 *   THE SCHEDULER: startJobs() checks every minute whether any job is due (first check 45 seconds after start). Errors never crash the server: they are logged and stored in job_runs.
 *   ADMIN: listJobStatus() and recentRuns() feed the admin Jobs panel; runJob(job, "manual") is the "Run now" button.
 *
 * CONNECTS TO: db tables job_runs (migration 009), jobs/jobs.ts (the job list), modules/admin/admin-jobs.ts, server.ts (startJobs / stopJobs).
 *
 * AI NOTE: A job must be IDEMPOTENT (safe to run twice, and to run again after a crash). Never put secrets or personal data in `details`.
 */
import { logger } from "../config/config";
import { query } from "../db/database";

export type Schedule =
  | { kind: "interval"; everyMinutes: number }
  | { kind: "daily"; hourUtc: number }
  | { kind: "weekly"; weekday: number; hourUtc: number };

export type JobResult = Record<string, unknown>;
export type Trigger = "schedule" | "manual";

export interface JobDefinition {
  name: string;
  title: string;
  description: string;
  schedule: Schedule;
  run: (now: Date) => Promise<JobResult>;
}

export interface RunOutcome {
  name: string;
  status: "ok" | "failed" | "skipped";
  details: JobResult;
  error: string | null;
  message: string | null;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MAX_RUNTIME_MINUTES = 30;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/* ------------------------------------------------------------------ */
/* Pure time logic                                                      */
/* ------------------------------------------------------------------ */

type SlotSchedule = Extract<Schedule, { kind: "daily" | "weekly" }>;

/** The most recent scheduled moment at or before `now` (milliseconds, UTC). */
export function latestSlot(schedule: SlotSchedule, now: number): number {
  const date = new Date(now);
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  if (schedule.kind === "daily") {
    const slot = midnight + schedule.hourUtc * HOUR_MS;
    return slot <= now ? slot : slot - DAY_MS;
  }
  const daysBack = (date.getUTCDay() - schedule.weekday + 7) % 7;
  const slot = midnight - daysBack * DAY_MS + schedule.hourUtc * HOUR_MS;
  return slot <= now ? slot : slot - 7 * DAY_MS;
}

/** Is the job due now, given the time of its last successful run (or null if it never succeeded)? */
export function isDue(schedule: Schedule, lastSuccess: number | null, now: number): boolean {
  if (schedule.kind === "interval") return lastSuccess === null || now - lastSuccess >= schedule.everyMinutes * 60_000;
  const slot = latestSlot(schedule, now);
  if (lastSuccess === null) return now - slot < 3 * HOUR_MS;
  return lastSuccess < slot;
}

/** When the job will run next (milliseconds). */
export function nextRunAt(schedule: Schedule, lastSuccess: number | null, now: number): number {
  if (schedule.kind === "interval") return lastSuccess === null ? now : Math.max(now, lastSuccess + schedule.everyMinutes * 60_000);
  const slot = latestSlot(schedule, now);
  const period = schedule.kind === "daily" ? DAY_MS : 7 * DAY_MS;
  if (lastSuccess === null) return now - slot < 3 * HOUR_MS ? now : slot + period;
  return lastSuccess < slot ? now : slot + period;
}

export function describeSchedule(schedule: Schedule): string {
  if (schedule.kind === "interval") {
    return schedule.everyMinutes % 60 === 0 ? `every ${schedule.everyMinutes / 60} hour(s)` : `every ${schedule.everyMinutes} minutes`;
  }
  const pad = (n: number): string => String(n).padStart(2, "0");
  const time = `${pad(schedule.hourUtc)}:00 UTC (${pad((schedule.hourUtc + 3) % 24)}:00 Nairobi)`;
  return schedule.kind === "daily" ? `every day at ${time}` : `every ${WEEKDAYS[schedule.weekday] ?? "week"} at ${time}`;
}

/* ------------------------------------------------------------------ */
/* Running a job                                                        */
/* ------------------------------------------------------------------ */

const runningHere = new Set<string>();

const isUniqueViolation = (err: unknown): boolean => typeof err === "object" && err !== null && (err as { code?: string }).code === "23505";

export async function runJob(job: JobDefinition, triggeredBy: Trigger, now: Date = new Date()): Promise<RunOutcome> {
  const skipped = (message: string): RunOutcome => ({ name: job.name, status: "skipped", details: {}, error: null, message });
  if (runningHere.has(job.name)) return skipped("This job is already running on this server.");
  runningHere.add(job.name);

  let runId: string | null = null;
  try {
    // A run that never finished (the server crashed) must not block the job forever.
    await query(
      `UPDATE job_runs SET status = 'failed', finished_at = now(), error = 'abandoned: no finish after ' || $2::int || ' minutes'
        WHERE name = $1 AND status = 'running' AND started_at < now() - make_interval(mins => $2::int)`,
      [job.name, MAX_RUNTIME_MINUTES],
    );
    try {
      const inserted = await query<{ id: string }>("INSERT INTO job_runs (name, status, triggered_by) VALUES ($1, 'running', $2) RETURNING id::text AS id", [job.name, triggeredBy]);
      runId = inserted.rows[0]?.id ?? null;
    } catch (err) {
      if (isUniqueViolation(err)) return skipped("This job is already running on another server.");
      throw err;
    }

    const details = await job.run(now);
    await query("UPDATE job_runs SET status = 'ok', finished_at = now(), details = $2::jsonb WHERE id = $1::bigint", [runId, JSON.stringify(details)]);
    logger.info({ job: job.name, triggeredBy, details }, "Job finished");
    return { name: job.name, status: "ok", details, error: null, message: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err, job: job.name }, "Job failed");
    if (runId) {
      await query("UPDATE job_runs SET status = 'failed', finished_at = now(), error = $2 WHERE id = $1::bigint", [runId, message.slice(0, 500)]).catch(() => undefined);
    }
    return { name: job.name, status: "failed", details: {}, error: message.slice(0, 500), message: null };
  } finally {
    runningHere.delete(job.name);
  }
}

/* ------------------------------------------------------------------ */
/* Scheduler                                                            */
/* ------------------------------------------------------------------ */

let tickTimer: NodeJS.Timeout | null = null;
let firstTimer: NodeJS.Timeout | null = null;

async function lastSuccessAt(name: string): Promise<number | null> {
  const result = await query<{ at: Date | null }>("SELECT max(finished_at) AS at FROM job_runs WHERE name = $1 AND status = 'ok'", [name]);
  const at = result.rows[0]?.at;
  return at ? new Date(at).getTime() : null;
}

async function tick(jobs: JobDefinition[]): Promise<void> {
  for (const job of jobs) {
    try {
      if (isDue(job.schedule, await lastSuccessAt(job.name), Date.now())) await runJob(job, "schedule");
    } catch (err) {
      logger.error({ err, job: job.name }, "Job check failed");
    }
  }
}

export function startJobs(jobs: JobDefinition[]): void {
  if (tickTimer) return;
  firstTimer = setTimeout(() => void tick(jobs), 45_000);
  tickTimer = setInterval(() => void tick(jobs), 60_000);
  firstTimer.unref();
  tickTimer.unref();
  logger.info({ jobs: jobs.map((j) => `${j.name} (${describeSchedule(j.schedule)})`) }, "Background jobs scheduled");
}

export function stopJobs(): void {
  if (firstTimer) clearTimeout(firstTimer);
  if (tickTimer) clearInterval(tickTimer);
  firstTimer = null;
  tickTimer = null;
}

/* ------------------------------------------------------------------ */
/* For the admin panel                                                  */
/* ------------------------------------------------------------------ */

interface RunRow {
  name: string;
  status: string;
  triggered_by: string;
  started_at: Date;
  finished_at: Date | null;
  details: JobResult;
  error: string | null;
}

export interface JobStatus {
  name: string;
  title: string;
  description: string;
  schedule: string;
  running: boolean;
  lastRun: { status: string; triggeredBy: string; startedAt: string; finishedAt: string | null; details: JobResult; error: string | null } | null;
  lastSuccessAt: string | null;
  nextRunAt: string;
}

export async function listJobStatus(jobs: JobDefinition[]): Promise<JobStatus[]> {
  const names = jobs.map((j) => j.name);
  const [latest, successes] = await Promise.all([
    query<RunRow>(
      `SELECT DISTINCT ON (name) name, status, triggered_by, started_at, finished_at, details, error
         FROM job_runs WHERE name = ANY($1::text[]) ORDER BY name, started_at DESC`,
      [names],
    ),
    query<{ name: string; at: Date }>("SELECT name, max(finished_at) AS at FROM job_runs WHERE status = 'ok' AND name = ANY($1::text[]) GROUP BY name", [names]),
  ]);
  const latestByName = new Map(latest.rows.map((r) => [r.name, r]));
  const successByName = new Map(successes.rows.map((r) => [r.name, new Date(r.at).getTime()]));
  const now = Date.now();

  return jobs.map((job) => {
    const run = latestByName.get(job.name);
    const lastSuccess = successByName.get(job.name) ?? null;
    return {
      name: job.name,
      title: job.title,
      description: job.description,
      schedule: describeSchedule(job.schedule),
      running: run?.status === "running",
      lastRun: run
        ? { status: run.status, triggeredBy: run.triggered_by, startedAt: new Date(run.started_at).toISOString(), finishedAt: run.finished_at ? new Date(run.finished_at).toISOString() : null, details: run.details, error: run.error }
        : null,
      lastSuccessAt: lastSuccess ? new Date(lastSuccess).toISOString() : null,
      nextRunAt: new Date(nextRunAt(job.schedule, lastSuccess, now)).toISOString(),
    };
  });
}

export async function recentRuns(name: string, limit = 20): Promise<Array<{ status: string; triggeredBy: string; startedAt: string; finishedAt: string | null; details: JobResult; error: string | null }>> {
  const result = await query<RunRow>(
    "SELECT name, status, triggered_by, started_at, finished_at, details, error FROM job_runs WHERE name = $1 ORDER BY started_at DESC LIMIT $2",
    [name, Math.min(Math.max(limit, 1), 50)],
  );
  return result.rows.map((r) => ({
    status: r.status,
    triggeredBy: r.triggered_by,
    startedAt: new Date(r.started_at).toISOString(),
    finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
    details: r.details,
    error: r.error,
  }));
}

// File: server/src/jobs/runner.ts
// End of file