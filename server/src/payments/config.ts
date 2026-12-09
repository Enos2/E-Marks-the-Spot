/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/payments/config.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Reads and checks the payment settings from the environment, and says plainly what is wrong when they are incomplete.
 *
 * DETAILED EXPLANATION:
 *   PAYMENTS_MODE:   "off" (default: nobody can buy anything), "simulated" (development only: the purchase screen works with Approve / Cancel buttons and no real money moves; refused when
 *                    NODE_ENV=production) or "daraja" (real M-Pesa through Safaricom's Daraja API).
 *   For "daraja" these are required: MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE (digits), MPESA_PASSKEY, MPESA_CALLBACK_BASE_URL (the public HTTPS address of THIS API, no
 *   trailing slash) and MPESA_CALLBACK_SECRET (a random string of at least 24 characters that becomes part of the callback address). Optional: MPESA_ENV (sandbox by default, or production),
 *   MPESA_TRANSACTION_TYPE (CustomerPayBillOnline by default, or CustomerBuyGoodsOnline for a till number).
 *   PRICES in Kenyan shillings: PLUS_PRICE_MONTH_KES (default 199) and PLUS_PRICE_YEAR_KES (default 1999). These are PLACEHOLDERS: decide your real prices.
 *   readPaymentsConfig() is PURE (it takes the environment as an argument), so it is unit-tested and also used by scripts/doctor.ts. getPaymentsConfig() reads process.env once, when first used.
 *   `usable` is true only when the mode is not "off" and there are no problems; `problems` lists every mistake in words (never printing a secret).
 *
 * CONNECTS TO: payments/service.ts, modules/payments/payments.ts, scripts/doctor.ts.
 *
 * AI NOTE: Never import config/config.ts here (this file must stay free of side effects so the doctor can use it). Never log the secrets.
 */

export type PaymentsMode = "off" | "simulated" | "daraja";

export interface PaymentsConfig {
  mode: PaymentsMode;
  usable: boolean;
  problems: string[];
  isProd: boolean;
  darajaBaseUrl: string;
  darajaEnv: "sandbox" | "production";
  consumerKey: string;
  consumerSecret: string;
  shortcode: string;
  passkey: string;
  transactionType: "CustomerPayBillOnline" | "CustomerBuyGoodsOnline";
  callbackBaseUrl: string;
  callbackSecret: string;
  prices: { plus_month: number; plus_year: number };
}

type Source = Record<string, string | undefined>;

export function readPaymentsConfig(source: Source = process.env): PaymentsConfig {
  const problems: string[] = [];
  const get = (name: string): string => (source[name] ?? "").trim();
  const isProd = get("NODE_ENV") === "production";

  const rawMode = (get("PAYMENTS_MODE") || "off").toLowerCase();
  let mode: PaymentsMode = "off";
  if (rawMode === "off" || rawMode === "simulated" || rawMode === "daraja") mode = rawMode;
  else problems.push(`PAYMENTS_MODE "${rawMode}" is not valid: use off, simulated or daraja.`);

  const price = (name: string, fallback: number): number => {
    const raw = get(name);
    if (!raw) return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 150_000) {
      problems.push(`${name} must be a whole number of shillings from 1 to 150000.`);
      return fallback;
    }
    return value;
  };
  const prices = { plus_month: price("PLUS_PRICE_MONTH_KES", 199), plus_year: price("PLUS_PRICE_YEAR_KES", 1999) };

  const darajaEnv = get("MPESA_ENV").toLowerCase() === "production" ? "production" : "sandbox";
  if (get("MPESA_ENV") && !["sandbox", "production"].includes(get("MPESA_ENV").toLowerCase())) problems.push("MPESA_ENV must be sandbox or production.");
  const transactionType = get("MPESA_TRANSACTION_TYPE") === "CustomerBuyGoodsOnline" ? "CustomerBuyGoodsOnline" : "CustomerPayBillOnline";
  if (get("MPESA_TRANSACTION_TYPE") && !["CustomerPayBillOnline", "CustomerBuyGoodsOnline"].includes(get("MPESA_TRANSACTION_TYPE"))) {
    problems.push("MPESA_TRANSACTION_TYPE must be CustomerPayBillOnline or CustomerBuyGoodsOnline.");
  }

  const config: PaymentsConfig = {
    mode,
    usable: false,
    problems,
    isProd,
    darajaBaseUrl: darajaEnv === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke",
    darajaEnv,
    consumerKey: get("MPESA_CONSUMER_KEY"),
    consumerSecret: get("MPESA_CONSUMER_SECRET"),
    shortcode: get("MPESA_SHORTCODE"),
    passkey: get("MPESA_PASSKEY"),
    transactionType,
    callbackBaseUrl: get("MPESA_CALLBACK_BASE_URL").replace(/\/$/, ""),
    callbackSecret: get("MPESA_CALLBACK_SECRET"),
    prices,
  };

  if (mode === "simulated" && isProd) problems.push("PAYMENTS_MODE=simulated is not allowed in production: no real money would move.");

  if (mode === "daraja") {
    if (!config.consumerKey) problems.push("MPESA_CONSUMER_KEY is missing.");
    if (!config.consumerSecret) problems.push("MPESA_CONSUMER_SECRET is missing.");
    if (!/^\d{5,8}$/.test(config.shortcode)) problems.push("MPESA_SHORTCODE must be your paybill or till number (5 to 8 digits).");
    if (!config.passkey) problems.push("MPESA_PASSKEY is missing.");
    if (!/^https:\/\/[^/\s]+/i.test(config.callbackBaseUrl)) problems.push("MPESA_CALLBACK_BASE_URL must be the public HTTPS address of this API, for example https://api.example.com.");
    if (config.callbackSecret.length < 24) problems.push("MPESA_CALLBACK_SECRET must be a random string of at least 24 characters.");
    if (isProd && darajaEnv === "sandbox") problems.push("MPESA_ENV is sandbox while NODE_ENV is production: real customers cannot pay through the sandbox.");
  }

  config.usable = mode !== "off" && problems.length === 0;
  return config;
}

let cached: PaymentsConfig | null = null;

export function getPaymentsConfig(): PaymentsConfig {
  if (!cached) cached = readPaymentsConfig(process.env);
  return cached;
}

// File: server/src/payments/config.ts
// End of file