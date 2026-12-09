/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/payments/mpesa.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Everything specific to M-Pesa through Safaricom's Daraja API: cleaning phone numbers, building the request values, reading the callback, and the real network client.
 *
 * DETAILED EXPLANATION:
 *   PURE FUNCTIONS (unit-tested, no network):
 *     normalizeKenyanPhone()  accepts 0712345678, 0112345678, 712345678, +254712345678, 254 712 345 678 ... and returns 2547XXXXXXXX or 2541XXXXXXXX, or null when it is not a Kenyan mobile number.
 *     darajaTimestamp()       the time as YYYYMMDDHHmmss in Nairobi time (UTC+3), as Daraja expects.
 *     darajaPassword()        base64(shortcode + passkey + timestamp).
 *     parseStkCallback()      reads the JSON Safaricom posts to our callback address and returns only what we need. The phone number is reduced to its LAST 4 DIGITS right here.
 *   THE CLIENT (createDarajaProvider): gets an access token (cached until shortly before it expires), sends the STK Push ("Lipa na M-Pesa Online") and asks for the status (STK Query).
 *   Requests time out after 15 seconds. NO request or response body is ever logged (they contain phone numbers), and errors shown to members are generic.
 *   IMPORTANT: the field names and endpoints follow Safaricom's public Daraja documentation as I know it. VERIFY them against the current Daraja documentation and test in the SANDBOX before
 *   going live (docs/PAYMENTS.md has the checklist). In particular, a request that is still being processed is treated as "waiting" when Daraja answers with the error code 500.001.1001.
 *
 * CONNECTS TO: payments/provider.ts (the interface), payments/config.ts, payments/service.ts.
 *
 * AI NOTE: Never log tokens, passkeys, phone numbers or response bodies. Never trust a callback alone: payments/service.ts confirms with query() before crediting.
 */
import type { PaymentsConfig } from "./config";
import { PaymentProviderError, type Initiated, type InitiateInput, type PaymentProvider, type QueryResult } from "./provider";

/* ------------------------------------------------------------------ */
/* Pure helpers                                                         */
/* ------------------------------------------------------------------ */

export function normalizeKenyanPhone(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, "").replace(/^\+/, "");
  if (!/^\d+$/.test(digits)) return null;
  let national: string;
  if (/^0[17]\d{8}$/.test(digits)) national = digits.slice(1);
  else if (/^[17]\d{8}$/.test(digits)) national = digits;
  else if (/^254[17]\d{8}$/.test(digits)) national = digits.slice(3);
  else return null;
  return `254${national}`;
}

export function darajaTimestamp(date: Date): string {
  const nairobi = new Date(date.getTime() + 3 * 3_600_000);
  const p = (n: number, width = 2): string => String(n).padStart(width, "0");
  return `${p(nairobi.getUTCFullYear(), 4)}${p(nairobi.getUTCMonth() + 1)}${p(nairobi.getUTCDate())}${p(nairobi.getUTCHours())}${p(nairobi.getUTCMinutes())}${p(nairobi.getUTCSeconds())}`;
}

export function darajaPassword(shortcode: string, passkey: string, timestamp: string): string {
  return Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");
}

export interface ParsedCallback {
  merchantRequestId: string;
  checkoutRequestId: string;
  resultCode: number;
  resultDesc: string;
  amount: number | null;
  receipt: string | null;
  phoneLast4: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads Safaricom's STK callback. Returns null when the body does not look like one. */
export function parseStkCallback(body: unknown): ParsedCallback | null {
  if (!isRecord(body) || !isRecord(body["Body"])) return null;
  const callback = body["Body"]["stkCallback"];
  if (!isRecord(callback)) return null;

  const checkoutRequestId = callback["CheckoutRequestID"];
  const merchantRequestId = callback["MerchantRequestID"];
  const resultCode = Number(callback["ResultCode"]);
  if (typeof checkoutRequestId !== "string" || checkoutRequestId.length < 3 || checkoutRequestId.length > 100) return null;
  if (!Number.isInteger(resultCode)) return null;

  const metadata = callback["CallbackMetadata"];
  const items = isRecord(metadata) && Array.isArray(metadata["Item"]) ? (metadata["Item"] as unknown[]) : [];
  const valueOf = (name: string): unknown => {
    for (const item of items) if (isRecord(item) && item["Name"] === name) return item["Value"];
    return undefined;
  };

  const amountRaw = Number(valueOf("Amount"));
  const receiptRaw = valueOf("MpesaReceiptNumber");
  const phoneDigits = String(valueOf("PhoneNumber") ?? "").replace(/\D/g, "");

  return {
    merchantRequestId: typeof merchantRequestId === "string" ? merchantRequestId.slice(0, 100) : "",
    checkoutRequestId,
    resultCode,
    resultDesc: typeof callback["ResultDesc"] === "string" ? (callback["ResultDesc"] as string).slice(0, 200) : "",
    amount: Number.isFinite(amountRaw) && valueOf("Amount") !== undefined ? amountRaw : null,
    receipt: typeof receiptRaw === "string" && /^[A-Z0-9]{8,12}$/.test(receiptRaw) ? receiptRaw : null,
    phoneLast4: phoneDigits.length >= 4 ? phoneDigits.slice(-4) : null,
  };
}

/* ------------------------------------------------------------------ */
/* The real client                                                      */
/* ------------------------------------------------------------------ */

const TIMEOUT_MS = 15_000;

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await response.json();
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function createDarajaProvider(config: PaymentsConfig): PaymentProvider {
  let token: { value: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token && token.expiresAt > Date.now() + 30_000) return token.value;
    const basic = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString("base64");
    let response: Response;
    try {
      response = await fetch(`${config.darajaBaseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
        headers: { Authorization: `Basic ${basic}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new PaymentProviderError("M-Pesa could not be reached. Please try again in a moment.");
    }
    const body = await readJson(response);
    const value = body["access_token"];
    if (!response.ok || typeof value !== "string") throw new PaymentProviderError("M-Pesa did not accept our credentials. Please try again later.");
    token = { value, expiresAt: Date.now() + (Number(body["expires_in"]) || 3000) * 1000 };
    return value;
  }

  async function post(path: string, payload: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
    const bearer = await accessToken();
    try {
      const response = await fetch(`${config.darajaBaseUrl}${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return { status: response.status, body: await readJson(response) };
    } catch {
      throw new PaymentProviderError("M-Pesa could not be reached. Please try again in a moment.");
    }
  }

  return {
    name: "mpesa",

    async initiate(input: InitiateInput): Promise<Initiated> {
      const timestamp = darajaTimestamp(new Date());
      const { status, body } = await post("/mpesa/stkpush/v1/processrequest", {
        BusinessShortCode: config.shortcode,
        Password: darajaPassword(config.shortcode, config.passkey, timestamp),
        Timestamp: timestamp,
        TransactionType: config.transactionType,
        Amount: input.amountKes,
        PartyA: input.phone,
        PartyB: config.shortcode,
        PhoneNumber: input.phone,
        CallBackURL: input.callbackUrl,
        AccountReference: input.reference.slice(0, 12),
        TransactionDesc: input.description.slice(0, 13),
      });
      const checkoutRequestId = body["CheckoutRequestID"];
      const merchantRequestId = body["MerchantRequestID"];
      if (status < 200 || status >= 300 || String(body["ResponseCode"]) !== "0" || typeof checkoutRequestId !== "string") {
        throw new PaymentProviderError("M-Pesa did not send the payment prompt. Check the phone number and try again.");
      }
      return { merchantRequestId: typeof merchantRequestId === "string" ? merchantRequestId : "", checkoutRequestId };
    },

    async query(checkoutRequestId: string): Promise<QueryResult> {
      const timestamp = darajaTimestamp(new Date());
      const { status, body } = await post("/mpesa/stkpushquery/v1/query", {
        BusinessShortCode: config.shortcode,
        Password: darajaPassword(config.shortcode, config.passkey, timestamp),
        Timestamp: timestamp,
        CheckoutRequestID: checkoutRequestId,
      });
      // Daraja answers "still being processed" with an error (HTTP 500, errorCode 500.001.1001): that is NOT a failure, the customer has not finished yet.
      if (String(body["errorCode"]) === "500.001.1001") return { resultCode: null, resultDesc: "The payment is still being processed" };
      const resultCode = Number(body["ResultCode"]);
      if (status < 200 || status >= 300 || !Number.isInteger(resultCode)) return { resultCode: null, resultDesc: "The status could not be read yet" };
      return { resultCode, resultDesc: typeof body["ResultDesc"] === "string" ? (body["ResultDesc"] as string).slice(0, 200) : "" };
    },
  };
}

// File: server/src/payments/mpesa.ts
// End of file