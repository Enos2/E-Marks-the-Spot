/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/admin-jobs-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls to the admin job tools of the server (/api/v1/admin/jobs).
 *
 * DETAILED EXPLANATION:
 *   list() returns every background job with its schedule in words, whether it is running, its last run, the last success and the next run. runs(name) returns the last 20 runs of one job.
 *   run(name) runs the job now and returns the outcome (ok, failed or skipped). All calls need an admin role with the system.manage permission (the server checks it every time).
 *   Separate from lib/endpoints.ts on purpose.
 *
 * CONNECTS TO: lib/api.ts (apiRequest), server/src/modules/admin/admin-jobs.ts.
 */
import { apiRequest } from "./api";

const A = { auth: true } as const;

export interface JobRun {
  status: string;
  triggeredBy: string;
  startedAt: string;
  finishedAt: string | null;
  details: Record<string, unknown>;
  error: string | null;
}

export interface JobStatus {
  name: string;
  title: string;
  description: string;
  schedule: string;
  running: boolean;
  lastRun: JobRun | null;
  lastSuccessAt: string | null;
  nextRunAt: string;
}

export interface RunOutcome {
  name: string;
  status: "ok" | "failed" | "skipped";
  details: Record<string, unknown>;
  error: string | null;
  message: string | null;
}

export const adminJobsApi = {
  list: () => apiRequest<{ items: JobStatus[] }>("/admin/jobs", A),
  runs: (name: string) => apiRequest<{ items: JobRun[] }>(`/admin/jobs/${name}/runs`, A),
  run: (name: string) => apiRequest<RunOutcome>(`/admin/jobs/${name}/run`, { ...A, method: "POST" }),
};

// File: web/src/lib/admin-jobs-api.ts
// End of file