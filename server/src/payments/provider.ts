/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/payments/provider.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The shape of a payment provider (what the rest of the code may ask of it), plus the SIMULATED provider used for development and tests.
 *
 * DETAILED EXPLANATION:
 *   A provider can do two things:
 *     initiate()  asks the provider to send the payment prompt to the customer's phone and returns the provider's request ids;
 *     query()     asks the provider "what happened to this request?". resultCode 0 = paid, a positive number = failed or cancelled, null = still waiting.
 *   Keeping this as an interface means the service code (payments/service.ts) works the same for real M-Pesa (payments/mpesa.ts), for the simulated provider and for the fake providers in the tests.
 *   SIMULATED provider: no network, no money. initiate() makes up request ids; query() answers "waiting" until the purchase screen's Approve or Cancel button (POST /payments/simulate/:id)
 *   records an outcome with setSimulatedOutcome(). It lives in memory, so it is for ONE server process and for development only (config refuses it in production).
 *
 * CONNECTS TO: payments/mpesa.ts, payments/service.ts, modules/payments/payments.ts.
 *
 * AI NOTE: A provider error message must be safe to show to a member (no secrets, no raw provider bodies).
 */
import { randomUUID } from "node:crypto";

export class PaymentProviderError extends Error {}

export interface InitiateInput {
  paymentId: string;
  amountKes: number;
  /** Full phone number in 2547XXXXXXXX form. Used once and never stored or logged. */
  phone: string;
  reference: string;
  description: string;
  callbackUrl: string;
}

export interface Initiated {
  merchantRequestId: string;
  checkoutRequestId: string;
}

export interface QueryResult {
  /** 0 = paid; a positive number = failed or cancelled; null = still waiting. */
  resultCode: number | null;
  resultDesc: string;
}

export interface PaymentProvider {
  name: "mpesa" | "simulated";
  initiate(input: InitiateInput): Promise<Initiated>;
  query(checkoutRequestId: string): Promise<QueryResult>;
}

const simulatedOutcomes = new Map<string, number>();

export function setSimulatedOutcome(checkoutRequestId: string, resultCode: number): void {
  simulatedOutcomes.set(checkoutRequestId, resultCode);
}

export function createSimulatedProvider(): PaymentProvider {
  return {
    name: "simulated",
    async initiate() {
      const id = randomUUID();
      return { merchantRequestId: `sim-merchant-${id}`, checkoutRequestId: `sim-checkout-${id}` };
    },
    async query(checkoutRequestId: string) {
      const outcome = simulatedOutcomes.get(checkoutRequestId);
      if (outcome === undefined) return { resultCode: null, resultDesc: "Waiting for the simulated customer" };
      return { resultCode: outcome, resultDesc: outcome === 0 ? "Simulated payment succeeded" : "Simulated payment was cancelled" };
    },
  };
}

// File: server/src/payments/provider.ts
// End of file