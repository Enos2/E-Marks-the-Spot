/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/admin/admin-jobs.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin tools for background jobs: see each job's status and history, and run one now. Mounted at /api/v1/admin/jobs (before the general admin router, see app.ts).
 *
 * DETAILED EXPLANATION:
 *   Every route needs: a signed-in member with an admin role who holds the permission "system.manage" (checked on every request by a router-level guard).
 *   GET  /                 every job with its schedule in words, whether it is running, its last run (status, who started it, details, error), the last success and the next run.
 *   GET  /:name/runs       the last 20 runs of one job.
 *   POST /:name/run        run the job now ("Run now"). If it is already running, the answer says so and nothing is started twice. The action is written to the audit log
 *                          (admin.job_run_manual) with the job name and the result. A failed run answers 200 with status "failed" and the error text, so the panel can show it.
 *
 * CONNECTS TO: jobs/runner.ts, jobs/jobs.ts, middleware (requireAdmin, requirePermission, recordAudit).
 *
 * AI NOTE: Keep the router-level guard at the top. A job never receives input from the request.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { HttpError, asyncHandler, recordAudit, requireAdmin, requireAuth, requirePermission, validate, writeLimiter } from "../../middleware/security-middleware";
import { JOBS, getJob } from "../../jobs/jobs";
import { listJobStatus, recentRuns, runJob } from "../../jobs/runner";

export const adminJobsRouter = Router();

adminJobsRouter.use(requireAuth, requireAdmin, requirePermission("system.manage"));

const getParams = <T>(req: Request): T => req.params as unknown as T;
const nameParams = z.object({ name: z.string().regex(/^[a-z0-9-]{1,40}$/) });

adminJobsRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json({ items: await listJobStatus(JOBS) });
  }),
);

adminJobsRouter.get(
  "/:name/runs",
  validate(nameParams, "params"),
  asyncHandler(async (req, res) => {
    const { name } = getParams<z.infer<typeof nameParams>>(req);
    if (!getJob(name)) throw new HttpError(404, "Job not found.", "not_found");
    res.json({ items: await recentRuns(name, 20) });
  }),
);

adminJobsRouter.post(
  "/:name/run",
  writeLimiter,
  validate(nameParams, "params"),
  asyncHandler(async (req, res) => {
    const { name } = getParams<z.infer<typeof nameParams>>(req);
    const job = getJob(name);
    if (!job) throw new HttpError(404, "Job not found.", "not_found");
    const outcome = await runJob(job, "manual");
    await recordAudit(req, { action: "admin.job_run_manual", targetType: "job", targetId: name, metadata: { status: outcome.status, details: outcome.details, error: outcome.error } });
    res.json(outcome);
  }),
);

// File: server/src/modules/admin/admin-jobs.ts
// End of file