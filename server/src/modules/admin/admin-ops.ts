/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/admin/admin-ops.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin "Operations" tools: the health of the email queue and the list of unexpected server errors. Mounted at /api/v1/admin/ops (before the general admin router, see app.ts).
 *
 * DETAILED EXPLANATION:
 *   Every route needs a signed-in admin with the permission "system.manage" (router-level guard).
 *   GET  /summary            {outbox: {queued, retrying, sending, dead, sentLast24h, oldestQueuedSeconds}, errors: {open, last24h}} - numbers only.
 *   POST /outbox/process     send what is due right now (up to 20) and report how many were sent, retried or gave up. Audited.
 *   GET  /outbox/dead        emails that gave up (recipient MASKED, subject, tries, the last error text).
 *   POST /outbox/:id/retry   put a dead email back in the queue. POST /outbox/:id/cancel   drop it (its text is wiped). Both audited.
 *   GET  /errors?status=     the grouped errors, most recent first (50): type, scrubbed message, code location, route pattern, how many times, first and last seen, the request id to look up in the log.
 *   POST /errors/:id/status  {status: open | resolved | ignored}. Audited.
 *   No message text and no personal data is shown anywhere here.
 *
 * CONNECTS TO: lib/outbox.ts, lib/error-capture.ts (table error_events), middleware (requireAdmin, requirePermission, recordAudit).
 *
 * AI NOTE: Keep the router-level guard. Never add message bodies or request data to these answers.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import { cancelEmail, listDeadEmails, outboxStats, processOutbox, retryDeadEmail } from "../../lib/outbox";
import { HttpError, asyncHandler, recordAudit, requireAdmin, requireAuth, requirePermission, validate, writeLimiter } from "../../middleware/security-middleware";

export const adminOpsRouter = Router();

adminOpsRouter.use(requireAuth, requireAdmin, requirePermission("system.manage"));

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;
const getBody = <T>(req: Request): T => req.body as unknown as T;

const idParams = z.object({ id: z.string().regex(/^\d{1,18}$/) });
const errorsQuery = z.object({ status: z.enum(["open", "resolved", "ignored"]).optional() });
const statusSchema = z.object({ status: z.enum(["open", "resolved", "ignored"]) }).strict();

adminOpsRouter.get(
  "/summary",
  asyncHandler(async (_req, res) => {
    const [outbox, errors] = await Promise.all([
      outboxStats(),
      query<{ open: number; last24h: number }>(
        `SELECT (SELECT count(*)::int FROM error_events WHERE status = 'open') AS open,
                (SELECT COALESCE(sum(occurrences), 0)::int FROM error_events WHERE last_seen > now() - interval '24 hours') AS last24h`,
      ),
    ]);
    res.json({ outbox, errors: { open: errors.rows[0]?.open ?? 0, last24h: errors.rows[0]?.last24h ?? 0 } });
  }),
);

adminOpsRouter.post(
  "/outbox/process",
  writeLimiter,
  asyncHandler(async (req, res) => {
    const summary = await processOutbox(20);
    await recordAudit(req, { action: "admin.outbox_processed", targetType: "outbox", targetId: "all", metadata: { ...summary } });
    res.json(summary);
  }),
);

adminOpsRouter.get(
  "/outbox/dead",
  asyncHandler(async (_req, res) => {
    res.json({ items: await listDeadEmails(50) });
  }),
);

adminOpsRouter.post(
  "/outbox/:id/retry",
  writeLimiter,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    if (!(await retryDeadEmail(id))) throw new HttpError(404, "That email cannot be retried (it may have been sent or cancelled).", "not_found");
    await recordAudit(req, { action: "admin.outbox_retry", targetType: "outbox", targetId: id, metadata: {} });
    res.json({ queued: true });
  }),
);

adminOpsRouter.post(
  "/outbox/:id/cancel",
  writeLimiter,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    if (!(await cancelEmail(id))) throw new HttpError(404, "That email cannot be cancelled.", "not_found");
    await recordAudit(req, { action: "admin.outbox_cancel", targetType: "outbox", targetId: id, metadata: {} });
    res.json({ cancelled: true });
  }),
);

adminOpsRouter.get(
  "/errors",
  validate(errorsQuery, "query"),
  asyncHandler(async (req, res) => {
    const { status } = getQuery<z.infer<typeof errorsQuery>>(req);
    const result = await query<{
      id: string;
      name: string;
      message: string;
      stack_top: string | null;
      route: string | null;
      status_code: number | null;
      occurrences: number;
      first_seen: Date;
      last_seen: Date;
      status: string;
      sample_request_id: string | null;
    }>(
      `SELECT id::text AS id, name, message, stack_top, route, status_code, occurrences, first_seen, last_seen, status, sample_request_id
         FROM error_events WHERE ($1::text IS NULL OR status = $1) ORDER BY last_seen DESC LIMIT 50`,
      [status ?? null],
    );
    res.json({
      items: result.rows.map((r) => ({
        id: r.id,
        name: r.name,
        message: r.message,
        location: r.stack_top,
        route: r.route,
        statusCode: r.status_code,
        occurrences: r.occurrences,
        firstSeen: r.first_seen,
        lastSeen: r.last_seen,
        status: r.status,
        requestId: r.sample_request_id,
      })),
    });
  }),
);

adminOpsRouter.post(
  "/errors/:id/status",
  writeLimiter,
  validate(idParams, "params"),
  validate(statusSchema),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const { status } = getBody<z.infer<typeof statusSchema>>(req);
    const result = await query("UPDATE error_events SET status = $2 WHERE id = $1::bigint", [id, status]);
    if (!result.rowCount) throw new HttpError(404, "Error not found.", "not_found");
    await recordAudit(req, { action: "admin.error_status", targetType: "error", targetId: id, metadata: { status } });
    res.json({ status });
  }),
);

// File: server/src/modules/admin/admin-ops.ts
// End of file