/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/payments.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests for the money logic of Plus, using a FAKE payment provider (no network, no real money).
 *
 * DETAILED EXPLANATION:
 *   The tests play both the customer and Safaricom and check that:
 *     - starting a purchase creates ONE pending payment, saves only the last 4 digits of the phone, and a second attempt while one is waiting is refused (409);
 *     - a confirmed success callback credits Plus (about one month ahead), stores the receipt and a repeated callback changes nothing (idempotent);
 *     - a success callback that the provider does NOT confirm credits nothing and leaves the payment pending;
 *     - a success with the wrong amount credits nothing;
 *     - a cancelled payment credits nothing and allows a new attempt;
 *     - a callback for an unknown payment is ignored; a damaged callback is ignored;
 *     - the same M-Pesa receipt cannot pay twice;
 *     - a payment can be read only by its owner; an admin gift extends Plus; reconcile settles a payment whose callback never arrived.
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/payments/service.ts, src/payments/config.ts, src/lib/entitlements.ts, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { getEntitlements } from "../../src/lib/entitlements";
import { readPaymentsConfig } from "../../src/payments/config";
import type { PaymentProvider } from "../../src/payments/provider";
import { createCheckout, getMembership, getPaymentForUser, grantMembership, handleMpesaCallback, reconcilePayment } from "../../src/payments/service";
import { RUN_DB, cleanup, createUser, type TestUser } from "./test-helpers";

const config = readPaymentsConfig({ PAYMENTS_MODE: "simulated", NODE_ENV: "development", PLUS_PRICE_MONTH_KES: "150", PLUS_PRICE_YEAR_KES: "1500" });

let confirm: number | null = 0; // what the fake provider answers to "what happened to this request?"
const provider: PaymentProvider = {
  name: "simulated",
  async initiate() {
    return { merchantRequestId: `m-${randomUUID()}`, checkoutRequestId: `c-${randomUUID()}` };
  },
  async query() {
    return { resultCode: confirm, resultDesc: confirm === 0 ? "ok" : "waiting" };
  },
};
const deps = { provider, config };

function callback(checkoutRequestId: string, code: number, amount: number, receipt: string | null): unknown {
  return {
    Body: {
      stkCallback: {
        MerchantRequestID: "m",
        CheckoutRequestID: checkoutRequestId,
        ResultCode: code,
        ResultDesc: code === 0 ? "The service request is processed successfully." : "Request cancelled by user",
        ...(code === 0
          ? {
              CallbackMetadata: {
                Item: [
                  { Name: "Amount", Value: amount },
                  { Name: "MpesaReceiptNumber", Value: receipt },
                  { Name: "PhoneNumber", Value: 254712345678 },
                ],
              },
            }
          : {}),
      },
    },
  };
}

async function checkoutId(paymentId: string): Promise<string> {
  const row = await query<{ checkout_request_id: string }>("SELECT checkout_request_id FROM payments WHERE id = $1", [paymentId]);
  return row.rows[0]!.checkout_request_id;
}

describe("Plus payments (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let buyer: TestUser;
  let stranger: TestUser;

  before(async () => {
    buyer = await createUser("buyer");
    stranger = await createUser("stranger");
    users.push(buyer, stranger);
  });

  after(async () => {
    await cleanup(users);
  });

  it("starts one pending payment, keeps only the last 4 digits, and refuses a second one while waiting", async () => {
    confirm = 0;
    const { id } = await createCheckout(buyer.id, "plus_month", "254712345678", deps);
    const row = await query<Record<string, unknown>>("SELECT * FROM payments WHERE id = $1", [id]);
    assert.equal(row.rows[0]!["status"], "pending");
    assert.equal(row.rows[0]!["amount_kes"], 150);
    assert.equal(row.rows[0]!["phone_last4"], "5678");
    assert.ok(!JSON.stringify(row.rows[0]).includes("254712345678"), "no full phone number is stored");
    await assert.rejects(
      () => createCheckout(buyer.id, "plus_month", "254712345678", deps),
      (err: unknown) => (err as { status?: number }).status === 409,
    );
  });

  it("does not credit a success that the provider does not confirm", async () => {
    const pending = await query<{ id: string }>("SELECT id FROM payments WHERE user_id = $1 AND status = 'pending'", [buyer.id]);
    const id = pending.rows[0]!.id;
    const checkout = await checkoutId(id);
    confirm = null; // the provider says "still waiting"
    await handleMpesaCallback(deps, callback(checkout, 0, 150, "AAAA111111"));
    assert.equal((await getPaymentForUser(buyer.id, id))!.status, "pending");
    assert.equal((await getMembership(buyer.id)).active, false);
  });

  it("credits a confirmed success once, and a repeated callback changes nothing", async () => {
    const pending = await query<{ id: string }>("SELECT id FROM payments WHERE user_id = $1 AND status = 'pending'", [buyer.id]);
    const id = pending.rows[0]!.id;
    const checkout = await checkoutId(id);
    confirm = 0;
    await handleMpesaCallback(deps, callback(checkout, 0, 150, "NLJ7RT61SV"));
    const first = await getMembership(buyer.id);
    assert.equal(first.active, true);
    const monthAhead = new Date(first.until!).getTime() - Date.now();
    assert.ok(monthAhead > 27 * 86_400_000 && monthAhead < 32 * 86_400_000, "about one month ahead");
    const payment = await getPaymentForUser(buyer.id, id);
    assert.equal(payment!.status, "succeeded");
    assert.equal(payment!.receipt, "NLJ7RT61SV");

    await handleMpesaCallback(deps, callback(checkout, 0, 150, "NLJ7RT61SV"));
    assert.equal((await getMembership(buyer.id)).until, first.until, "a repeated callback must not extend Plus again");
    assert.equal((await getEntitlements(buyer.id)).plus, true);
  });

  it("refuses a wrong amount and credits nothing", async () => {
    const { id } = await createCheckout(stranger.id, "plus_month", "254712345678", deps);
    const checkout = await checkoutId(id);
    confirm = 0;
    await handleMpesaCallback(deps, callback(checkout, 0, 1, "BBBB222222"));
    assert.equal((await getPaymentForUser(stranger.id, id))!.status, "failed");
    assert.equal((await getMembership(stranger.id)).active, false);
  });

  it("marks a cancelled payment and allows a new attempt", async () => {
    const { id } = await createCheckout(stranger.id, "plus_year", "254712345678", deps);
    const checkout = await checkoutId(id);
    await handleMpesaCallback(deps, callback(checkout, 1032, 0, null));
    assert.equal((await getPaymentForUser(stranger.id, id))!.status, "cancelled");
    const again = await createCheckout(stranger.id, "plus_year", "254712345678", deps);
    assert.ok(again.id);
  });

  it("ignores unknown and damaged callbacks", async () => {
    assert.equal(await handleMpesaCallback(deps, callback(`c-${randomUUID()}`, 0, 150, "CCCC333333")), "ignored");
    assert.equal(await handleMpesaCallback(deps, { nonsense: true }), "ignored");
    assert.equal(await handleMpesaCallback(deps, null), "ignored");
  });

  it("never lets the same receipt pay twice", async () => {
    const { id } = await createCheckout(stranger.id, "plus_month", "254712345678", { provider, config }).catch(async () => {
      // a pending payment from the previous test: settle it first
      const waiting = await query<{ id: string }>("SELECT id FROM payments WHERE user_id = $1 AND status = 'pending'", [stranger.id]);
      await handleMpesaCallback(deps, callback(await checkoutId(waiting.rows[0]!.id), 1032, 0, null));
      return createCheckout(stranger.id, "plus_month", "254712345678", deps);
    });
    confirm = 0;
    await handleMpesaCallback(deps, callback(await checkoutId(id), 0, 150, "NLJ7RT61SV")); // the receipt the buyer already used
    assert.equal(
      (await getMembership(stranger.id)).active,
      false,
      "a receipt that already paid cannot pay again",
    );
  });

  it("lets only the owner read a payment", async () => {
    const mine = await query<{ id: string }>("SELECT id FROM payments WHERE user_id = $1 LIMIT 1", [buyer.id]);
    assert.ok(await getPaymentForUser(buyer.id, mine.rows[0]!.id));
    assert.equal(await getPaymentForUser(stranger.id, mine.rows[0]!.id), null);
  });

  it("settles a payment whose callback never arrived (reconcile), and lets an admin gift Plus", async () => {
    const gifted = await createUser("gifted");
    users.push(gifted);
    const { id } = await createCheckout(gifted.id, "plus_month", "254712345678", deps);
    confirm = 0;
    assert.equal(await reconcilePayment(deps, id), "succeeded");
    assert.equal((await getMembership(gifted.id)).active, true);

    const before = new Date((await getMembership(gifted.id)).until!).getTime();
    await grantMembership(gifted.id, 2);
    const after = new Date((await getMembership(gifted.id)).until!).getTime();
    assert.ok(after - before > 55 * 86_400_000, "two more months");
    assert.equal((await getMembership(gifted.id)).grantedByAdmin, true);
  });
});

// File: server/tests/db/payments.test.ts
// End of file