/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/admin-ops-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls to the admin operations tools of the server (/api/v1/admin/ops): the email queue and the error tracker.
 *
 * DETAILED EXPLANATION:
 *   summary() returns the numbers of the email queue (waiting, retrying, dead, sent in the last 24 hours, age of the oldest waiting email) and of the error tracker (open errors, occurrences in
 *   the last 24 hours). processNow() sends what is due. deadEmails() lists emails that gave up (recipient masked); retry(id) and cancel(id) act on one. errors(status) lists the grouped errors;
 *   setErrorStatus(id, status) marks one open, resolved or ignored. All calls need an admin role with the system.manage permission (the server checks it every time).
 *   Separate from lib/endpoints.ts on purpose.
 *
 * CONNECTS TO: lib/api.ts (apiRequest), server/src/modules/admin/admin-ops.ts.
 */
import { apiRequest } from "./api";

const A = { auth: true } as const;

export interface OutboxStats {
  queued: number;
  retrying: number;
  sending: number;
  dead: number;
  sentLast24h: number;
  oldestQueuedSeconds: number | null;
}

export interface OpsSummary {
  outbox: OutboxStats;
  errors: { open: number; last24h: number };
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

export type ErrorStatus = "open" | "resolved" | "ignored";

export interface TrackedError {
  id: string;
  name: string;
  message: string;
  location: string | null;
  route: string | null;
  statusCode: number | null;
  occurrences: number;
  firstSeen: string;
  lastSeen: string;
  status: ErrorStatus;
  requestId: string | null;
}

export const adminOpsApi = {
  summary: () => apiRequest<OpsSummary>("/admin/ops/summary", A),
  processNow: () => apiRequest<{ claimed: number; sent: number; retried: number; dead: number }>("/admin/ops/outbox/process", { ...A, method: "POST" }),
  deadEmails: () => apiRequest<{ items: DeadEmail[] }>("/admin/ops/outbox/dead", A),
  retry: (id: string) => apiRequest<{ queued: boolean }>(`/admin/ops/outbox/${id}/retry`, { ...A, method: "POST" }),
  cancel: (id: string) => apiRequest<{ cancelled: boolean }>(`/admin/ops/outbox/${id}/cancel`, { ...A, method: "POST" }),
  errors: (status?: ErrorStatus) => apiRequest<{ items: TrackedError[] }>("/admin/ops/errors", { ...A, query: status ? { status } : {} }),
  setErrorStatus: (id: string, status: ErrorStatus) => apiRequest<{ status: ErrorStatus }>(`/admin/ops/errors/${id}/status`, { ...A, method: "POST", body: { status } }),
};

// File: web/src/lib/admin-ops-api.ts
// End of file