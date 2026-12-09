/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/payments/payments.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The routes of the Plus purchase: the plans, the member's status, starting an M-Pesa payment, checking its progress, and the callback address Safaricom posts to. Mounted at /api/v1/payments.
 *
 * DETAILED EXPLANATION:
 *   GET  /plans                  public. {enabled, mode, plans: [{code, title, months, priceKes}], perks}. enabled is false until payments are configured (see payments/config.ts).
 *   GET  /me                   * {plus: {active, until, grantedByAdmin}, payments: the last 10 (amount, status, receipt, dates)}.
 *   POST /checkout             * {plan, phone}. Needs a VERIFIED email (for the receipt). The phone is cleaned to 2547XXXXXXXX, used once to send the M-Pesa prompt and never stored (only its last 4
 *                                digits). At most 5 attempts per hour. 409 when a payment is already waiting, 503 when payments are off. Answers 201 {id, status: "pending"}.
 *   GET  /:id                  * the member's own payment. If it is still pending after 45 seconds the server asks Safaricom directly (reconcile), so a lost callback does not leave the member waiting.
 *   POST /mpesa/callback/:secret   Safaricom posts the result here (no sign-in). The secret in the address must match MPESA_CALLBACK_SECRET (else 404). The server always answers
 *                                {ResultCode: 0} quickly so Safaricom does not retry; a "success" is credited ONLY after the server confirms it with Safaricom (see payments/service.ts).
 *   POST /simulate/:id         * development only (PAYMENTS_MODE=simulated and not production): body {outcome: "success" | "cancel"} plays the part of the customer.
 *   * = signed in required.
 *
 * CONNECTS TO: payments/config.ts, service.ts, mpesa.ts, provider.ts, plans.ts, lib/entitlements.ts, middleware.
 *
 * AI NOTE: Keep /plans, /me and the static POST paths BEFORE /:id. Never log a request body here (phone numbers). The request logger redacts the callback secret from the path (app.ts).
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import { HttpError, asyncHandler, optionalAuth, requireAuth, validate, writeLimiter } from "../../middleware/security-middleware";
import { getPaymentsConfig, type PaymentsConfig } from "../../payments/config";
import { createDarajaProvider, normalizeKenyanPhone } from "../../payments/mpesa";
import { PERKS, PLANS, PLAN_CODES } from "../../payments/plans";
import { createSimulatedProvider, setSimulatedOutcome, type PaymentProvider } from "../../payments/provider";
import { applyResult, createCheckout, getMembership, getPaymentForUser, handleMpesaCallback, listPaymentsForUser, reconcilePayment } from "../../payments/service";

export const paymentsRouter = Router();

const getBody = <T>(req: Request): T => req.body as unknown as T;
const getParams = <T>(req: Request): T => req.params as unknown as T;

const checkoutSchema = z.object({ plan: z.enum(PLAN_CODES), phone: z.string().trim().min(9).max(20) }).strict();
const idParams = z.object({ id: z.string().uuid() });
const simulateSchema = z.object({ outcome: z.enum(["success", "cancel"]) }).strict();

let provider: { mode: string; value: PaymentProvider | null } | null = null;
function getProvider(config: PaymentsConfig): PaymentProvider | null {
  if (provider && provider.mode === config.mode) return provider.value;
  const value = !config.usable ? null : config.mode === "daraja" ? createDarajaProvider(config) : config.mode === "simulated" ? createSimulatedProvider() : null;
  provider = { mode: config.mode, value };
  return value;
}

function publicView(payment: NonNullable<Awaited<ReturnType<typeof getPaymentForUser>>>) {
  return {
    id: payment.id,
    planCode: payment.planCode,
    amountKes: payment.amountKes,
    status: payment.status,
    receipt: payment.receipt,
    resultDesc: payment.resultDesc,
    createdAt: payment.createdAt,
    paidAt: payment.paidAt,
  };
}

const secretMatches = (given: string, expected: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return expected.length > 0 && a.length === b.length && timingSafeEqual(a, b);
};

/* ------------------------------------------------------------------ */
/* Plans and my status                                                  */
/* ------------------------------------------------------------------ */

paymentsRouter.get(
  "/plans",
  optionalAuth,
  asyncHandler(async (_req, res) => {
    const config = getPaymentsConfig();
    res.json({
      enabled: config.usable,
      mode: config.usable ? config.mode : "off",
      plans: PLAN_CODES.map((code) => ({ code, title: PLANS[code].title, months: PLANS[code].months, priceKes: config.prices[code] })),
      perks: PERKS,
    });
  }),
);

paymentsRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const [plus, payments] = await Promise.all([getMembership(me), listPaymentsForUser(me, 10)]);
    res.json({ plus, payments: payments.map(publicView) });
  }),
);

/* ------------------------------------------------------------------ */
/* Buying                                                               */
/* ------------------------------------------------------------------ */

paymentsRouter.post(
  "/checkout",
  requireAuth,
  writeLimiter,
  validate(checkoutSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const body = getBody<z.infer<typeof checkoutSchema>>(req);
    const config = getPaymentsConfig();
    const active = getProvider(config);
    if (!config.usable || !active) throw new HttpError(503, "Payments are not available right now.", "payments_unavailable");

    const verified = await query("SELECT 1 FROM users WHERE id = $1 AND email_verified_at IS NOT NULL AND status = 'active'", [me]);
    if (!verified.rowCount) throw new HttpError(400, "Please verify your email address first, so we can send your receipt.", "email_not_verified");

    const phone = normalizeKenyanPhone(body.phone);
    if (!phone) throw new HttpError(400, "Enter a Safaricom number like 0712 345 678.", "invalid_phone");

    const recent = await query<{ n: number }>("SELECT count(*)::int AS n FROM payments WHERE user_id = $1 AND created_at > now() - interval '1 hour'", [me]);
    if ((recent.rows[0]?.n ?? 0) >= 5) throw new HttpError(429, "Too many attempts. Please try again in an hour.", "rate_limited");

    const { id } = await createCheckout(me, body.plan, phone, { provider: active, config });
    res.status(201).json({ id, status: "pending", message: "Check your phone and enter your M-Pesa PIN to finish." });
  }),
);

/* ------------------------------------------------------------------ */
/* Safaricom's callback (no sign-in)                                    */
/* ------------------------------------------------------------------ */

paymentsRouter.post(
  "/mpesa/callback/:secret",
  asyncHandler(async (req, res) => {
    const config = getPaymentsConfig();
    const active = getProvider(config);
    const { secret } = getParams<{ secret: string }>(req);
    if (config.mode !== "daraja" || !active || !secretMatches(secret, config.callbackSecret)) throw new HttpError(404, "Not found.", "not_found");
    try {
      await handleMpesaCallback({ provider: active, config }, req.body);
    } catch {
      // Whatever went wrong, answer 200 so Safaricom does not keep retrying; the member's payment is settled by reconcile.
    }
    res.json({ ResultCode: 0, ResultDesc: "Accepted" });
  }),
);

/* ------------------------------------------------------------------ */
/* Development: play the customer                                       */
/* ------------------------------------------------------------------ */

paymentsRouter.post(
  "/simulate/:id",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(simulateSchema),
  asyncHandler(async (req, res) => {
    const config = getPaymentsConfig();
    if (config.mode !== "simulated" || config.isProd || !config.usable) throw new HttpError(404, "Not found.", "not_found");
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const { outcome } = getBody<z.infer<typeof simulateSchema>>(req);
    const payment = await getPaymentForUser(req.auth!.userId, id);
    if (!payment || payment.status !== "pending" || !payment.checkoutRequestId) throw new HttpError(404, "No waiting payment found.", "not_found");

    const code = outcome === "success" ? 0 : 1032;
    setSimulatedOutcome(payment.checkoutRequestId, code);
    await applyResult(
      payment.checkoutRequestId,
      { resultCode: code, resultDesc: outcome === "success" ? "Simulated payment" : "Simulated cancel", amount: payment.amountKes, receipt: outcome === "success" ? `SIM${randomBytes(4).toString("hex").toUpperCase()}` : null },
      "simulated",
    );
    const updated = await getPaymentForUser(req.auth!.userId, id);
    res.json({ payment: updated ? publicView(updated) : null });
  }),
);

/* ------------------------------------------------------------------ */
/* Progress of one payment (declared last: /:id)                        */
/* ------------------------------------------------------------------ */

paymentsRouter.get(
  "/:id",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    let payment = await getPaymentForUser(me, id);
    if (!payment) throw new HttpError(404, "Payment not found.", "not_found");

    if (payment.status === "pending" && Date.now() - new Date(payment.createdAt).getTime() > 45_000) {
      const config = getPaymentsConfig();
      const active = getProvider(config);
      if (active) {
        await reconcilePayment({ provider: active, config }, id);
        payment = (await getPaymentForUser(me, id)) ?? payment;
      }
    }
    res.json({ payment: publicView(payment), plus: await getMembership(me) });
  }),
);

// File: server/src/modules/payments/payments.ts
// End of file