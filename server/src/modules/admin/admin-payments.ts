/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/admin/admin-payments.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin tools for payments and Plus memberships. Mounted at /api/v1/admin/payments (before the general admin router, see app.ts).
 *
 * DETAILED EXPLANATION:
 *   Every route needs a signed-in admin with the permission "system.manage" (router-level guard).
 *   GET  /summary          numbers only: payments received in the last 30 days (count and shillings), failed or cancelled, waiting now, and members with Plus right now.
 *   GET  /                 the payments, newest first (?status= filter, 20 per page): who (username), plan, amount, status, receipt, last 4 digits of the phone, date. No full phone numbers exist.
 *   POST /:id/reconcile    asks the payment provider about a pending or expired payment and applies the answer (for a lost callback). Audited.
 *   POST /grant            {username, months 1-12, reason}: gives a member Plus for free (a gift or a fix). Audited (admin.membership_granted) with the reason.
 *   Payments themselves cannot be edited or deleted here: the record is the evidence.
 *
 * CONNECTS TO: payments/service.ts, payments/config.ts, middleware (requireAdmin, requirePermission, recordAudit), lib/pagination.
 *
 * AI NOTE: Keep the router-level guard. Never show a full phone number or any provider secret.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import { applyCursor, buildPage, decodeCursor, pageQuerySchema } from "../../lib/pagination";
import { HttpError, asyncHandler, recordAudit, requireAdmin, requireAuth, requirePermission, validate, writeLimiter } from "../../middleware/security-middleware";
import { getPaymentsConfig } from "../../payments/config";
import { createDarajaProvider } from "../../payments/mpesa";
import { createSimulatedProvider, type PaymentProvider } from "../../payments/provider";
import { getMembership, grantMembership, reconcilePayment } from "../../payments/service";

export const adminPaymentsRouter = Router();

adminPaymentsRouter.use(requireAuth, requireAdmin, requirePermission("system.manage"));

const getQuery = <T>(req: Request): T => req.query as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;
const getBody = <T>(req: Request): T => req.body as unknown as T;

const listQuery = pageQuerySchema.extend({ status: z.enum(["pending", "succeeded", "failed", "cancelled", "expired"]).optional() });
const idParams = z.object({ id: z.string().uuid() });
const grantSchema = z
  .object({
    username: z.string().regex(/^[A-Za-z0-9_]{3,30}$/),
    months: z.number().int().min(1).max(12),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

interface Row {
  id: string;
  username: string;
  plan_code: string;
  amount_kes: number;
  status: string;
  mpesa_receipt: string | null;
  phone_last4: string | null;
  result_desc: string | null;
  provider: string;
  created_at: Date;
  paid_at: Date | null;
  cursor_t: string;
}

adminPaymentsRouter.get(
  "/summary",
  asyncHandler(async (_req, res) => {
    const result = await query<{ paid_30d: number; revenue_30d: number; unpaid_30d: number; pending: number; active_members: number }>(
      `SELECT
         (SELECT count(*)::int FROM payments WHERE status = 'succeeded' AND paid_at > now() - interval '30 days') AS paid_30d,
         (SELECT COALESCE(sum(amount_kes), 0)::int FROM payments WHERE status = 'succeeded' AND paid_at > now() - interval '30 days') AS revenue_30d,
         (SELECT count(*)::int FROM payments WHERE status IN ('failed', 'cancelled', 'expired') AND created_at > now() - interval '30 days') AS unpaid_30d,
         (SELECT count(*)::int FROM payments WHERE status = 'pending') AS pending,
         (SELECT count(*)::int FROM memberships WHERE current_period_end > now()) AS active_members`,
    );
    const row = result.rows[0]!;
    const config = getPaymentsConfig();
    res.json({
      paidLast30Days: row.paid_30d,
      revenueLast30DaysKes: row.revenue_30d,
      unpaidLast30Days: row.unpaid_30d,
      pendingNow: row.pending,
      activeMembers: row.active_members,
      mode: config.mode,
      usable: config.usable,
      problems: config.problems,
    });
  }),
);

adminPaymentsRouter.get(
  "/",
  validate(listQuery, "query"),
  asyncHandler(async (req, res) => {
    const qy = getQuery<z.infer<typeof listQuery>>(req);
    const params: unknown[] = [];
    let where = "TRUE";
    if (qy.status) {
      params.push(qy.status);
      where = `p.status = $${params.length}`;
    }
    const cursorSql = applyCursor(decodeCursor(qy.cursor), params, "p.created_at", "p.id");
    params.push(qy.limit + 1);
    const result = await query<Row>(
      `SELECT p.id, u.username::text AS username, p.plan_code, p.amount_kes, p.status, p.mpesa_receipt, p.phone_last4, p.result_desc, p.provider,
              p.created_at, p.paid_at, p.created_at::text AS cursor_t
         FROM payments p JOIN users u ON u.id = p.user_id
        WHERE ${where} ${cursorSql} ORDER BY p.created_at DESC, p.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = buildPage(result.rows, qy.limit);
    res.json({
      items: page.items.map((r) => ({
        id: r.id,
        username: r.username,
        planCode: r.plan_code,
        amountKes: r.amount_kes,
        status: r.status,
        receipt: r.mpesa_receipt,
        phoneLast4: r.phone_last4,
        resultDesc: r.result_desc,
        provider: r.provider,
        createdAt: r.created_at,
        paidAt: r.paid_at,
      })),
      nextCursor: page.nextCursor,
    });
  }),
);

adminPaymentsRouter.post(
  "/:id/reconcile",
  writeLimiter,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const config = getPaymentsConfig();
    const provider: PaymentProvider | null = !config.usable ? null : config.mode === "daraja" ? createDarajaProvider(config) : createSimulatedProvider();
    if (!provider) throw new HttpError(503, "Payments are not configured.", "payments_unavailable");
    const status = await reconcilePayment({ provider, config }, id);
    if (status === null) throw new HttpError(404, "Payment not found.", "not_found");
    await recordAudit(req, { action: "admin.payment_reconciled", targetType: "payment", targetId: id, metadata: { status } });
    res.json({ status });
  }),
);

adminPaymentsRouter.post(
  "/grant",
  writeLimiter,
  validate(grantSchema),
  asyncHandler(async (req, res) => {
    const body = getBody<z.infer<typeof grantSchema>>(req);
    const found = await query<{ id: string }>("SELECT id FROM users WHERE username = $1 AND status = 'active'", [body.username]);
    const user = found.rows[0];
    if (!user) throw new HttpError(404, "Member not found.", "not_found");
    const end = await grantMembership(user.id, body.months);
    await recordAudit(req, { action: "admin.membership_granted", targetType: "user", targetId: user.id, metadata: { months: body.months, reason: body.reason, until: end.toISOString() } });
    res.json({ until: end.toISOString(), plus: await getMembership(user.id) });
  }),
);

// File: server/src/modules/admin/admin-payments.ts
// End of file