/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/payments/service.ts
 * STATUS: UPDATED FILE - the payment receipt email now goes through the email retry queue (lib/outbox.ts), so a temporary email problem no longer loses a receipt.
 *
 * PURPOSE:
 *   The money logic of Plus: start a purchase, handle what the payment provider tells us, credit the membership exactly once, and look payments up. All database work for payments lives here.
 *
 * DETAILED EXPLANATION:
 *   START (createCheckout): marks the member's stale pending payments as expired (older than 5 minutes), inserts a pending payment (the database allows only ONE pending payment per member, so a
 *   double click answers 409 instead of charging twice), and asks the provider to send the prompt. If the provider refuses, the payment is marked failed and the member sees a plain message.
 *   The full phone number is passed to the provider ONCE and never stored; only its last 4 digits are saved.
 *   RESULT (applyResult), always inside one database transaction with the payment row locked:
 *     - A payment that already succeeded is never changed (idempotent: a repeated callback does nothing).
 *     - Success: the amount reported by the provider must equal the amount we asked for (otherwise the payment is marked failed, an event "amount_mismatch" is logged and NOTHING is credited);
 *       the M-Pesa receipt is saved (unique: a receipt can never pay twice); the membership is extended; the member gets an in-app notification and an email receipt (queued, with retries).
 *     - Failure: result 1032 (the customer cancelled) = cancelled; anything else = failed.
 *   CALLBACK (handleMpesaCallback): a callback is only a HINT. Before crediting a success we ask the provider directly (query) and credit only if it confirms code 0. An unconfirmed
 *   "success" is logged ("callback_unverified") and the payment stays pending; reconcilePayment() can settle it later (also used when a callback never arrives).
 *   GIFTS (grantMembership): an admin can extend a member's Plus for free; recorded as granted_by_admin.
 *   Every step writes a row in payment_events (never containing a phone number).
 *
 * CONNECTS TO: payments/config.ts, plans.ts, provider.ts, mpesa.ts, lib/entitlements.ts, lib/notify.ts, lib/outbox.ts, db tables payments, payment_events, memberships (migration 010).
 *
 * AI NOTE: Never credit a membership without a confirmed success. Never store a full phone number. Keep applyResult idempotent and inside the transaction.
 */
import type { PoolClient } from "pg";
import { logger } from "../config/config";
import { query, withTransaction } from "../db/database";
import { invalidateEntitlements } from "../lib/entitlements";
import { notifyUser } from "../lib/notify";
import { queueEmail } from "../lib/outbox";
import { HttpError } from "../middleware/security-middleware";
import type { PaymentsConfig } from "./config";
import { parseStkCallback } from "./mpesa";
import { PLANS, extendPeriod, type PlanCode } from "./plans";
import { PaymentProviderError, type PaymentProvider } from "./provider";

export interface PaymentDeps {
  provider: PaymentProvider;
  config: PaymentsConfig;
}

export type PaymentStatus = "pending" | "succeeded" | "failed" | "cancelled" | "expired";

export interface PaymentRecord {
  id: string;
  userId: string;
  planCode: PlanCode;
  amountKes: number;
  status: PaymentStatus;
  checkoutRequestId: string | null;
  receipt: string | null;
  resultDesc: string | null;
  createdAt: string;
  paidAt: string | null;
}

interface PaymentRow {
  id: string;
  user_id: string;
  plan_code: PlanCode;
  amount_kes: number;
  status: PaymentStatus;
  checkout_request_id: string | null;
  mpesa_receipt: string | null;
  result_desc: string | null;
  created_at: Date;
  paid_at: Date | null;
}

const COLUMNS = "id, user_id, plan_code, amount_kes, status, checkout_request_id, mpesa_receipt, result_desc, created_at, paid_at";
const isUniqueViolation = (err: unknown): boolean => typeof err === "object" && err !== null && (err as { code?: string }).code === "23505";

function toRecord(row: PaymentRow): PaymentRecord {
  return {
    id: row.id,
    userId: row.user_id,
    planCode: row.plan_code,
    amountKes: row.amount_kes,
    status: row.status,
    checkoutRequestId: row.checkout_request_id,
    receipt: row.mpesa_receipt,
    resultDesc: row.result_desc,
    createdAt: new Date(row.created_at).toISOString(),
    paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
  };
}

/** Writes an event. The detail must never contain a phone number. */
async function logEvent(paymentId: string | null, kind: string, detail: Record<string, unknown> = {}): Promise<void> {
  await query("INSERT INTO payment_events (payment_id, kind, detail) VALUES ($1, $2, $3::jsonb)", [paymentId, kind, JSON.stringify(detail)]).catch((err: unknown) => {
    logger.warn({ err, kind }, "Could not write a payment event");
  });
}

/* ------------------------------------------------------------------ */
/* Memberships                                                          */
/* ------------------------------------------------------------------ */

/** Extends (or starts) the member's Plus inside an open transaction. Returns the new end date. */
export async function extendMembership(client: PoolClient, userId: string, months: number, paymentId: string | null, byAdmin: boolean): Promise<Date> {
  const current = await client.query<{ current_period_end: Date }>("SELECT current_period_end FROM memberships WHERE user_id = $1 FOR UPDATE", [userId]);
  const currentEnd = current.rows[0] ? new Date(current.rows[0].current_period_end) : null;
  const end = extendPeriod(currentEnd, new Date(), months);
  await client.query(
    `INSERT INTO memberships (user_id, plan, started_at, current_period_end, last_payment_id, granted_by_admin)
     VALUES ($1, 'plus', now(), $2, $3, $4)
     ON CONFLICT (user_id) DO UPDATE
       SET current_period_end = EXCLUDED.current_period_end,
           last_payment_id = COALESCE(EXCLUDED.last_payment_id, memberships.last_payment_id),
           granted_by_admin = EXCLUDED.granted_by_admin`,
    [userId, end.toISOString(), paymentId, byAdmin],
  );
  return end;
}

/** An admin gift: extends Plus without a payment. */
export async function grantMembership(userId: string, months: number): Promise<Date> {
  const end = await withTransaction((client) => extendMembership(client, userId, months, null, true));
  invalidateEntitlements(userId);
  return end;
}

export async function getMembership(userId: string): Promise<{ active: boolean; until: string | null; grantedByAdmin: boolean }> {
  const result = await query<{ current_period_end: Date; granted_by_admin: boolean }>("SELECT current_period_end, granted_by_admin FROM memberships WHERE user_id = $1", [userId]);
  const row = result.rows[0];
  if (!row) return { active: false, until: null, grantedByAdmin: false };
  const end = new Date(row.current_period_end);
  return { active: end.getTime() > Date.now(), until: end.toISOString(), grantedByAdmin: row.granted_by_admin };
}

/* ------------------------------------------------------------------ */
/* Starting a purchase                                                  */
/* ------------------------------------------------------------------ */

export async function createCheckout(userId: string, planCode: PlanCode, phone: string, deps: PaymentDeps): Promise<{ id: string }> {
  const amount = deps.config.prices[planCode];
  await query("UPDATE payments SET status = 'expired', result_desc = 'No answer from the customer' WHERE user_id = $1 AND status = 'pending' AND created_at < now() - interval '5 minutes'", [userId]);

  let paymentId: string;
  try {
    const inserted = await query<{ id: string }>(
      "INSERT INTO payments (user_id, provider, plan_code, amount_kes, phone_last4) VALUES ($1, $2, $3, $4, $5) RETURNING id",
      [userId, deps.provider.name, planCode, amount, phone.slice(-4)],
    );
    paymentId = inserted.rows[0]!.id;
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, "You already have a payment waiting. Finish it on your phone, or wait a few minutes and try again.", "payment_pending");
    throw err;
  }

  try {
    const initiated = await deps.provider.initiate({
      paymentId,
      amountKes: amount,
      phone,
      reference: `EMTS-${paymentId.slice(0, 7)}`,
      description: "Plus",
      callbackUrl: `${deps.config.callbackBaseUrl}/api/v1/payments/mpesa/callback/${deps.config.callbackSecret}`,
    });
    await query("UPDATE payments SET merchant_request_id = $2, checkout_request_id = $3 WHERE id = $1", [paymentId, initiated.merchantRequestId || null, initiated.checkoutRequestId]);
    await logEvent(paymentId, "initiated", { provider: deps.provider.name, amountKes: amount });
    return { id: paymentId };
  } catch (err) {
    const message = err instanceof PaymentProviderError ? err.message : "The payment could not be started. Please try again.";
    await query("UPDATE payments SET status = 'failed', result_desc = $2 WHERE id = $1", [paymentId, message.slice(0, 200)]);
    await logEvent(paymentId, "initiate_failed", { message });
    if (!(err instanceof PaymentProviderError)) logger.error({ err }, "Unexpected error while starting a payment");
    throw new HttpError(502, message, "payment_provider_error");
  }
}

/* ------------------------------------------------------------------ */
/* Applying a result                                                    */
/* ------------------------------------------------------------------ */

export interface ProviderResult {
  resultCode: number;
  resultDesc: string;
  amount?: number | null;
  receipt?: string | null;
  phoneLast4?: string | null;
}

export type ApplyOutcome = "credited" | "already_done" | "marked_failed" | "marked_cancelled" | "rejected" | "unknown_payment";

export async function applyResult(checkoutRequestId: string, result: ProviderResult, source: "callback" | "query" | "simulated" | "admin"): Promise<ApplyOutcome> {
  let credited: { userId: string; planCode: PlanCode; amountKes: number; receipt: string | null; end: Date; paymentId: string } | null = null;
  let outcome: ApplyOutcome = "unknown_payment";

  try {
    await withTransaction(async (client) => {
      const found = await client.query<PaymentRow>(`SELECT ${COLUMNS} FROM payments WHERE checkout_request_id = $1 FOR UPDATE`, [checkoutRequestId]);
      const payment = found.rows[0];
      if (!payment) {
        outcome = "unknown_payment";
        return;
      }
      if (payment.status === "succeeded") {
        outcome = "already_done";
        return;
      }

      if (result.resultCode === 0) {
        if (result.amount !== undefined && result.amount !== null && result.amount !== payment.amount_kes) {
          await client.query("UPDATE payments SET status = 'failed', result_code = 0, result_desc = 'Amount mismatch: not credited' WHERE id = $1", [payment.id]);
          await client.query("INSERT INTO payment_events (payment_id, kind, detail) VALUES ($1, 'amount_mismatch', $2::jsonb)", [payment.id, JSON.stringify({ expected: payment.amount_kes, reported: result.amount, source })]);
          outcome = "rejected";
          return;
        }
        await client.query(
          `UPDATE payments SET status = 'succeeded', result_code = 0, result_desc = $2, mpesa_receipt = $3, phone_last4 = COALESCE($4, phone_last4), paid_at = now() WHERE id = $1`,
          [payment.id, (result.resultDesc || "Paid").slice(0, 200), result.receipt ?? null, result.phoneLast4 ?? null],
        );
        const end = await extendMembership(client, payment.user_id, PLANS[payment.plan_code].months, payment.id, false);
        await client.query("INSERT INTO payment_events (payment_id, kind, detail) VALUES ($1, 'credited', $2::jsonb)", [payment.id, JSON.stringify({ source, until: end.toISOString() })]);
        credited = { userId: payment.user_id, planCode: payment.plan_code, amountKes: payment.amount_kes, receipt: result.receipt ?? null, end, paymentId: payment.id };
        outcome = "credited";
        return;
      }

      const cancelled = result.resultCode === 1032;
      await client.query("UPDATE payments SET status = $2, result_code = $3, result_desc = $4 WHERE id = $1", [payment.id, cancelled ? "cancelled" : "failed", result.resultCode, (result.resultDesc || "Not paid").slice(0, 200)]);
      await client.query("INSERT INTO payment_events (payment_id, kind, detail) VALUES ($1, $2, $3::jsonb)", [payment.id, cancelled ? "cancelled" : "failed", JSON.stringify({ code: result.resultCode, source })]);
      outcome = cancelled ? "marked_cancelled" : "marked_failed";
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      // The same M-Pesa receipt number is already attached to another payment: never credit twice.
      await logEvent(null, "duplicate_receipt", { source });
      return "rejected";
    }
    throw err;
  }

  if (credited) {
    const done = credited as { userId: string; planCode: PlanCode; amountKes: number; receipt: string | null; end: Date; paymentId: string };
    invalidateEntitlements(done.userId);
    void sendReceipt(done.userId, done.planCode, done.amountKes, done.receipt, done.end);
  }
  return outcome;
}

async function sendReceipt(userId: string, planCode: PlanCode, amountKes: number, receipt: string | null, end: Date): Promise<void> {
  try {
    const until = end.toISOString().slice(0, 10);
    await notifyUser(userId, { type: "system.payment", title: "Payment received", body: `Thank you! Your Plus access is active until ${until}.`, data: {}, push: false });
    const user = await query<{ email: string; display_name: string }>("SELECT email::text AS email, display_name FROM users WHERE id = $1", [userId]);
    const row = user.rows[0];
    if (!row) return;
    // Queued, not sent directly: if the email provider has a hiccup the receipt is retried instead of lost.
    await queueEmail({
      userId,
      kind: "receipt",
      to: row.email,
      subject: "Your E Marks the Spot Plus receipt",
      text: [
        `Hi ${row.display_name},`,
        "",
        "Thank you for supporting E Marks the Spot!",
        "",
        `Plan: ${PLANS[planCode].title}`,
        `Amount: KES ${amountKes}`,
        receipt ? `M-Pesa receipt: ${receipt}` : "",
        `Plus is active until: ${until}`,
        "",
        "This is a one-off payment: nothing renews automatically.",
      ]
        .filter((line, index, all) => line !== "" || all[index - 1] !== "")
        .join("\n"),
    });
  } catch (err) {
    logger.warn({ err }, "Could not queue a payment receipt");
  }
}

/* ------------------------------------------------------------------ */
/* Callback and reconciliation                                          */
/* ------------------------------------------------------------------ */

/** Handles what Safaricom posted. A "success" is only credited after the provider itself confirms it. Never throws for a bad body. */
export async function handleMpesaCallback(deps: PaymentDeps, body: unknown): Promise<"processed" | "ignored"> {
  const parsed = parseStkCallback(body);
  if (!parsed) {
    await logEvent(null, "callback_unreadable");
    return "ignored";
  }
  const known = await query<{ id: string; status: PaymentStatus }>("SELECT id, status FROM payments WHERE checkout_request_id = $1", [parsed.checkoutRequestId]);
  const payment = known.rows[0];
  await logEvent(payment?.id ?? null, "callback_received", { code: parsed.resultCode, known: Boolean(payment) });
  if (!payment) return "ignored";
  if (payment.status === "succeeded") return "processed";

  if (parsed.resultCode === 0) {
    let confirmed = false;
    try {
      confirmed = (await deps.provider.query(parsed.checkoutRequestId)).resultCode === 0;
    } catch {
      confirmed = false;
    }
    if (!confirmed) {
      await logEvent(payment.id, "callback_unverified", { code: parsed.resultCode });
      return "ignored";
    }
  }
  await applyResult(parsed.checkoutRequestId, { resultCode: parsed.resultCode, resultDesc: parsed.resultDesc, amount: parsed.amount, receipt: parsed.receipt, phoneLast4: parsed.phoneLast4 }, "callback");
  return "processed";
}

/** Asks the provider about a payment that is still pending (or expired) and applies the answer. Used when a callback never arrived. */
export async function reconcilePayment(deps: PaymentDeps, paymentId: string): Promise<PaymentStatus | null> {
  const found = await query<PaymentRow>(`SELECT ${COLUMNS} FROM payments WHERE id = $1`, [paymentId]);
  const payment = found.rows[0];
  if (!payment) return null;
  if ((payment.status !== "pending" && payment.status !== "expired") || !payment.checkout_request_id) return payment.status;
  try {
    const answer = await deps.provider.query(payment.checkout_request_id);
    if (answer.resultCode !== null) await applyResult(payment.checkout_request_id, { resultCode: answer.resultCode, resultDesc: answer.resultDesc }, "query");
    await logEvent(payment.id, "reconciled", { code: answer.resultCode });
  } catch (err) {
    logger.warn({ err }, "Could not reconcile a payment");
  }
  const again = await query<{ status: PaymentStatus }>("SELECT status FROM payments WHERE id = $1", [paymentId]);
  return again.rows[0]?.status ?? null;
}

/* ------------------------------------------------------------------ */
/* Reading                                                              */
/* ------------------------------------------------------------------ */

export async function getPaymentForUser(userId: string, paymentId: string): Promise<PaymentRecord | null> {
  const result = await query<PaymentRow>(`SELECT ${COLUMNS} FROM payments WHERE id = $1 AND user_id = $2`, [paymentId, userId]);
  return result.rows[0] ? toRecord(result.rows[0]) : null;
}

export async function listPaymentsForUser(userId: string, limit = 10): Promise<PaymentRecord[]> {
  const result = await query<PaymentRow>(`SELECT ${COLUMNS} FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`, [userId, limit]);
  return result.rows.map(toRecord);
}

// File: server/src/payments/service.ts
// End of file