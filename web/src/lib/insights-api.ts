/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/insights-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls to the server's creator Insights routes (/api/v1/insights).
 *
 * DETAILED EXPLANATION:
 *   overview(days) returns totals, a day-by-day series, the previous period for comparison (views and opens are null when the previous period is older than the 14 days the feed counters are
 *   kept), the top 5 marks, which categories do best and an hour-of-day activity profile. mark(id, days) returns the same kind of numbers for one mark plus tips.
 *   Everything is about the signed-in member's OWN marks and contains counts only, never names. Separate from lib/endpoints.ts on purpose; the mobile app gets an IDENTICAL copy later.
 *
 * CONNECTS TO: lib/api.ts (apiRequest), server/src/modules/insights/insights.ts.
 */
import { apiRequest } from "./api";

const A = { auth: true } as const;

export interface InsightTotals {
  views: number;
  opens: number;
  likes: number;
  comments: number;
  reshares: number;
  saves: number;
  newFollowers: number;
}
export type InsightMetric = keyof InsightTotals;
export interface InsightDay extends InsightTotals {
  day: string;
}

export interface TopMark {
  id: string;
  title: string;
  category: string;
  visibility: string;
  totals: InsightTotals;
  points: number;
}

export interface InsightsOverview {
  days: number;
  timezone: string;
  feedCounterDays: number;
  series: InsightDay[];
  totals: InsightTotals;
  previous: Record<InsightMetric, number | null>;
  topMarks: TopMark[];
  categories: Array<{ category: string; marks: number; points: number }>;
  hourly: number[];
}

export interface MarkInsights {
  mark: { id: string; title: string; category: string; visibility: string; createdAt: string };
  days: number;
  series: InsightDay[];
  totals: InsightTotals;
  tips: string[];
}

export const insightsApi = {
  overview: (days: 7 | 14 | 30) => apiRequest<InsightsOverview>("/insights/overview", { ...A, query: { days } }),
  mark: (markId: string, days: 7 | 14 | 30) => apiRequest<MarkInsights>(`/insights/marks/${markId}`, { ...A, query: { days } }),
};

// File: web/src/lib/insights-api.ts
// End of file