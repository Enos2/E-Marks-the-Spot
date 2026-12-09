/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/payments-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls to the server's payment routes: the Plus plans, the member's status and receipts, starting and following an M-Pesa purchase, Plus-only insights, and the admin payment tools.
 *
 * DETAILED EXPLANATION:
 *   MEMBER: plans() (public: prices, perks, whether payments are enabled and in which mode), me() (Plus status and the last 10 payments), checkout(plan, phone) (starts the M-Pesa prompt),
 *   get(id) (progress of one payment), simulate(id, outcome) (development only: plays the customer), plusInsights(days) (60 or 90 days, Plus only).
 *   ADMIN (system.manage): summary(), list(), reconcile(id), grant(username, months, reason).
 *   The phone number is sent to the server once to start the prompt and is never kept by the website. Separate from lib/endpoints.ts on purpose.
 *
 * CONNECTS TO: lib/api.ts (apiRequest), lib/insights-api.ts (InsightsOverview), server/src/modules/payments, plus and admin-payments.
 */
import { apiRequest } from "./api";
import type { InsightsOverview } from "./insights-api";
import type { Page, PageParams } from "./endpoints";

const A = { auth: true } as const;

export type PlanCode = "plus_month" | "plus_year";
export type PaymentStatus = "pending" | "succeeded" | "failed" | "cancelled" | "expired";

export interface PlansResponse {
  enabled: boolean;
  mode: "off" | "simulated" | "daraja";
  plans: Array<{ code: PlanCode; title: string; months: number; priceKes: number }>;
  perks: string[];
}

export interface PlusStatus {
  active: boolean;
  until: string | null;
  grantedByAdmin: boolean;
}

export interface PaymentView {
  id: string;
  planCode: PlanCode;
  amountKes: number;
  status: PaymentStatus;
  receipt: string | null;
  resultDesc: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface AdminPaymentRow {
  id: string;
  username: string;
  planCode: PlanCode;
  amountKes: number;
  status: PaymentStatus;
  receipt: string | null;
  phoneLast4: string | null;
  resultDesc: string | null;
  provider: string;
  createdAt: string;
  paidAt: string | null;
}

export interface PaymentsSummary {
  paidLast30Days: number;
  revenueLast30DaysKes: number;
  unpaidLast30Days: number;
  pendingNow: number;
  activeMembers: number;
  mode: string;
  usable: boolean;
  problems: string[];
}

export const paymentsApi = {
  plans: () => apiRequest<PlansResponse>("/payments/plans", A),
  me: () => apiRequest<{ plus: PlusStatus; payments: PaymentView[] }>("/payments/me", A),
  checkout: (plan: PlanCode, phone: string) => apiRequest<{ id: string; status: "pending"; message: string }>("/payments/checkout", { ...A, method: "POST", body: { plan, phone } }),
  get: (id: string) => apiRequest<{ payment: PaymentView; plus: PlusStatus }>(`/payments/${id}`, A),
  simulate: (id: string, outcome: "success" | "cancel") => apiRequest<{ payment: PaymentView | null }>(`/payments/simulate/${id}`, { ...A, method: "POST", body: { outcome } }),
  plusInsights: (days: 60 | 90) => apiRequest<InsightsOverview>("/plus/insights", { ...A, query: { days } }),
};

export const adminPaymentsApi = {
  summary: () => apiRequest<PaymentsSummary>("/admin/payments/summary", A),
  list: (params: PageParams & { status?: PaymentStatus } = {}) => apiRequest<Page<AdminPaymentRow>>("/admin/payments", { ...A, query: params }),
  reconcile: (id: string) => apiRequest<{ status: PaymentStatus }>(`/admin/payments/${id}/reconcile`, { ...A, method: "POST" }),
  grant: (username: string, months: number, reason: string) =>
    apiRequest<{ until: string; plus: PlusStatus }>("/admin/payments/grant", { ...A, method: "POST", body: { username, months, reason } }),
};

// File: web/src/lib/payments-api.ts
// End of file