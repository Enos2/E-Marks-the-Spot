/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/payments.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Unit tests (no database, no network) for the payment building blocks: phone numbers, Daraja values, the callback reader, plan dates, the settings check and the entitlements.
 *
 * DETAILED EXPLANATION:
 *   PHONES: many ways of writing a Kenyan mobile number all become 2547XXXXXXXX (or 2541XXXXXXXX); landlines, foreign and garbage numbers are refused.
 *   DARAJA VALUES: the timestamp is in Nairobi time (UTC+3), the password is base64(shortcode + passkey + timestamp).
 *   CALLBACK: a success and a failure from Safaricom are read correctly; the phone number is reduced to its LAST 4 digits; a damaged body gives null.
 *   PLAN DATES: extending adds calendar months from the later of now and the current end; month ends are clamped; an expired membership restarts from today.
 *   SETTINGS: payments are off by default; the simulated mode is refused in production; incomplete real-money settings list every problem and are not usable; good settings are usable.
 *   ENTITLEMENTS: Plus means 90-day insights and CSV; free means 30 days; an expired membership is free again.
 *
 * CONNECTS TO: src/payments/*, src/lib/entitlements.ts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FREE_LIMITS, PLUS_LIMITS, entitlementsFor } from "../../src/lib/entitlements";
import { readPaymentsConfig } from "../../src/payments/config";
import { darajaPassword, darajaTimestamp, normalizeKenyanPhone, parseStkCallback } from "../../src/payments/mpesa";
import { addMonths, extendPeriod } from "../../src/payments/plans";

describe("Kenyan phone numbers", () => {
  it("accepts the usual ways of writing a Safaricom number", () => {
    for (const input of ["0712345678", "0712 345 678", "0712-345-678", "712345678", "+254712345678", "254712345678", "+254 712 345 678", "(0712) 345678"]) {
      assert.equal(normalizeKenyanPhone(input), "254712345678", input);
    }
    assert.equal(normalizeKenyanPhone("0112345678"), "254112345678");
    assert.equal(normalizeKenyanPhone("+254112345678"), "254112345678");
  });

  it("refuses anything that is not a Kenyan mobile number", () => {
    for (const input of ["", "abc", "0212345678", "07123456", "071234567890", "+255712345678", "+1 415 555 2671", "0712345678x", "254 2 1234567"]) {
      assert.equal(normalizeKenyanPhone(input), null, input);
    }
  });
});

describe("Daraja values", () => {
  it("writes the timestamp in Nairobi time", () => {
    assert.equal(darajaTimestamp(new Date(Date.UTC(2026, 11, 9, 12, 0, 0))), "20261209150000");
    assert.equal(darajaTimestamp(new Date(Date.UTC(2026, 11, 9, 22, 30, 5))), "20261210013005");
  });

  it("builds the password", () => {
    assert.equal(darajaPassword("174379", "pass", "20261209150000"), Buffer.from("174379pass20261209150000").toString("base64"));
  });
});

describe("reading the M-Pesa callback", () => {
  const success = {
    Body: {
      stkCallback: {
        MerchantRequestID: "29115-34620561-1",
        CheckoutRequestID: "ws_CO_191220191020363925",
        ResultCode: 0,
        ResultDesc: "The service request is processed successfully.",
        CallbackMetadata: {
          Item: [
            { Name: "Amount", Value: 199 },
            { Name: "MpesaReceiptNumber", Value: "NLJ7RT61SV" },
            { Name: "TransactionDate", Value: 20191219102115 },
            { Name: "PhoneNumber", Value: 254712345678 },
          ],
        },
      },
    },
  };

  it("reads a success and keeps only the last 4 digits of the phone", () => {
    const parsed = parseStkCallback(success)!;
    assert.equal(parsed.checkoutRequestId, "ws_CO_191220191020363925");
    assert.equal(parsed.resultCode, 0);
    assert.equal(parsed.amount, 199);
    assert.equal(parsed.receipt, "NLJ7RT61SV");
    assert.equal(parsed.phoneLast4, "5678");
    assert.ok(!JSON.stringify(parsed).includes("254712345678"), "the full number must not survive parsing");
  });

  it("reads a failure (customer cancelled) without metadata", () => {
    const parsed = parseStkCallback({ Body: { stkCallback: { MerchantRequestID: "m", CheckoutRequestID: "ws_CO_1", ResultCode: 1032, ResultDesc: "Request cancelled by user" } } })!;
    assert.equal(parsed.resultCode, 1032);
    assert.equal(parsed.amount, null);
    assert.equal(parsed.receipt, null);
    assert.equal(parsed.phoneLast4, null);
  });

  it("refuses damaged bodies and bad receipts", () => {
    for (const bad of [null, undefined, "text", 42, {}, { Body: {} }, { Body: { stkCallback: {} } }, { Body: { stkCallback: { CheckoutRequestID: "x", ResultCode: 0 } } }, { Body: { stkCallback: { CheckoutRequestID: "ws_CO_1", ResultCode: "abc" } } }]) {
      assert.equal(parseStkCallback(bad), null);
    }
    const odd = parseStkCallback({ Body: { stkCallback: { CheckoutRequestID: "ws_CO_1", ResultCode: 0, CallbackMetadata: { Item: [{ Name: "MpesaReceiptNumber", Value: "bad receipt!" }] } } } })!;
    assert.equal(odd.receipt, null);
  });
});

describe("plan dates", () => {
  const now = new Date(Date.UTC(2026, 11, 9, 12, 0, 0));

  it("adds calendar months and clamps at the end of short months", () => {
    assert.equal(addMonths(new Date(Date.UTC(2026, 0, 31)), 1).toISOString().slice(0, 10), "2026-02-28");
    assert.equal(addMonths(new Date(Date.UTC(2028, 0, 31)), 1).toISOString().slice(0, 10), "2028-02-29");
    assert.equal(addMonths(new Date(Date.UTC(2026, 11, 15)), 12).toISOString().slice(0, 10), "2027-12-15");
  });

  it("starts from today for a new or expired membership, and from the end date when time is left", () => {
    assert.equal(extendPeriod(null, now, 1).toISOString().slice(0, 10), "2027-01-09");
    assert.equal(extendPeriod(new Date(Date.UTC(2026, 10, 1)), now, 1).toISOString().slice(0, 10), "2027-01-09");
    assert.equal(extendPeriod(new Date(Date.UTC(2026, 11, 20)), now, 1).toISOString().slice(0, 10), "2027-01-20");
  });
});

describe("payment settings", () => {
  const goodDaraja = {
    PAYMENTS_MODE: "daraja",
    NODE_ENV: "production",
    MPESA_ENV: "production",
    MPESA_CONSUMER_KEY: "key",
    MPESA_CONSUMER_SECRET: "secret",
    MPESA_SHORTCODE: "123456",
    MPESA_PASSKEY: "passkey",
    MPESA_CALLBACK_BASE_URL: "https://api.example.com/",
    MPESA_CALLBACK_SECRET: "a".repeat(32),
  };

  it("is off by default, with default prices", () => {
    const config = readPaymentsConfig({});
    assert.equal(config.mode, "off");
    assert.equal(config.usable, false);
    assert.deepEqual(config.prices, { plus_month: 199, plus_year: 1999 });
  });

  it("allows the simulated mode in development but never in production", () => {
    assert.equal(readPaymentsConfig({ PAYMENTS_MODE: "simulated", NODE_ENV: "development" }).usable, true);
    const production = readPaymentsConfig({ PAYMENTS_MODE: "simulated", NODE_ENV: "production" });
    assert.equal(production.usable, false);
    assert.ok(production.problems.some((p) => /not allowed in production/.test(p)));
  });

  it("lists every missing real-money setting", () => {
    const config = readPaymentsConfig({ PAYMENTS_MODE: "daraja", NODE_ENV: "development" });
    assert.equal(config.usable, false);
    for (const name of ["MPESA_CONSUMER_KEY", "MPESA_CONSUMER_SECRET", "MPESA_SHORTCODE", "MPESA_PASSKEY", "MPESA_CALLBACK_BASE_URL", "MPESA_CALLBACK_SECRET"]) {
      assert.ok(config.problems.some((p) => p.includes(name)), `${name} should be reported`);
    }
  });

  it("accepts a complete configuration and removes the trailing slash", () => {
    const config = readPaymentsConfig(goodDaraja);
    assert.equal(config.usable, true, config.problems.join("; "));
    assert.equal(config.callbackBaseUrl, "https://api.example.com");
    assert.equal(config.darajaBaseUrl, "https://api.safaricom.co.ke");
  });

  it("refuses the sandbox in production, a short callback secret and an http callback address", () => {
    assert.ok(readPaymentsConfig({ ...goodDaraja, MPESA_ENV: "sandbox" }).problems.some((p) => /sandbox/.test(p)));
    assert.ok(readPaymentsConfig({ ...goodDaraja, MPESA_CALLBACK_SECRET: "short" }).problems.some((p) => /MPESA_CALLBACK_SECRET/.test(p)));
    assert.ok(readPaymentsConfig({ ...goodDaraja, MPESA_CALLBACK_BASE_URL: "http://api.example.com" }).problems.some((p) => /HTTPS/.test(p)));
  });

  it("reads prices and refuses nonsense prices", () => {
    assert.equal(readPaymentsConfig({ PLUS_PRICE_MONTH_KES: "250" }).prices.plus_month, 250);
    assert.ok(readPaymentsConfig({ PLUS_PRICE_MONTH_KES: "free" }).problems.length > 0);
    assert.ok(readPaymentsConfig({ PLUS_PRICE_YEAR_KES: "0" }).problems.length > 0);
    assert.ok(readPaymentsConfig({ PAYMENTS_MODE: "bitcoin" }).problems.length > 0);
  });
});

describe("entitlements", () => {
  const now = new Date(Date.UTC(2026, 11, 9));

  it("gives Plus members 90-day insights and CSV, and free members 30 days", () => {
    const plus = entitlementsFor(new Date(Date.UTC(2027, 0, 1)), now);
    assert.equal(plus.plus, true);
    assert.equal(plus.insightsMaxDays, PLUS_LIMITS.insightsMaxDays);
    assert.equal(plus.csvExport, true);
    const free = entitlementsFor(null, now);
    assert.equal(free.plus, false);
    assert.equal(free.insightsMaxDays, FREE_LIMITS.insightsMaxDays);
    assert.equal(free.csvExport, false);
    assert.ok(PLUS_LIMITS.insightsMaxDays > FREE_LIMITS.insightsMaxDays);
  });

  it("treats an expired membership as free", () => {
    assert.equal(entitlementsFor(new Date(Date.UTC(2026, 10, 1)), now).plus, false);
  });
});

// File: server/tests/unit/payments.test.ts
// End of file