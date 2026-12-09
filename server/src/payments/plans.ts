/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/payments/plans.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Plus plans and the date arithmetic for extending a membership. Pure code (no database, no network), unit-tested.
 *
 * DETAILED EXPLANATION:
 *   PLANS: plus_month (1 month) and plus_year (12 months). Prices are NOT here: they come from the environment (see payments/config.ts) so you can change them without code.
 *   extendPeriod(): a payment adds calendar months to the LATER of "now" and the current end date, so paying early never wastes the time left, and paying after expiry starts from today.
 *   Adding months keeps the day of the month where possible and clamps at the end of shorter months (31 January + 1 month = 28 February, or 29 in a leap year). Dates are UTC.
 *   PERKS lists, in words, the things Plus really gives today (shown on the Plus page). Add to it only when a perk is truly implemented.
 *
 * CONNECTS TO: payments/service.ts, lib/entitlements.ts, modules/payments/payments.ts.
 */

export const PLAN_CODES = ["plus_month", "plus_year"] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const PLANS: Record<PlanCode, { title: string; months: number }> = {
  plus_month: { title: "Plus, 1 month", months: 1 },
  plus_year: { title: "Plus, 12 months", months: 12 },
};

export const PERKS: string[] = [
  "Insights for the last 60 and 90 days (free members see 30)",
  "Download your insights as a spreadsheet (CSV)",
  "You help keep E Marks the Spot running, ad-free and free of data selling",
];

export function addMonths(base: Date, months: number): Date {
  const date = new Date(base.getTime());
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date;
}

export function extendPeriod(currentEnd: Date | null, now: Date, months: number): Date {
  const start = currentEnd && currentEnd.getTime() > now.getTime() ? currentEnd : now;
  return addMonths(start, months);
}

// File: server/src/payments/plans.ts
// End of file