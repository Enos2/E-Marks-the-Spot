/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/onboarding-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls for the "Getting started" checklist (member) and the "Beta health" numbers (admin).
 *
 * DETAILED EXPLANATION:
 *   onboardingApi.get() returns the steps (each with a done flag, a hint and the page to go to) and how many are done. adminBetaApi.overview() (stats.read) returns the beta numbers and the
 *   signups of the last 14 days. Separate from lib/endpoints.ts on purpose; an identical copy goes to the mobile app later.
 *
 * CONNECTS TO: lib/api.ts, server/src/modules/onboarding/onboarding.ts.
 */
import { apiRequest } from "./api";

const A = { auth: true } as const;

export interface OnboardingStep {
  id: string;
  title: string;
  hint: string;
  href: string;
  done: boolean;
  optional: boolean;
}

export interface BetaOverview {
  members: number;
  newMembers7d: number;
  activeMembers7d: number;
  verifiedEmails: number;
  marks7d: number;
  publicMarks: number;
  hunts7d: number;
  supportOpen: number;
  supportSafetyOpen: number;
  supportOldestHours: number;
  invitesUnused: number;
  invitesUsed: number;
  reportsOpen: number;
  listingsPending: number;
  picturesPending: number;
  errorsOpen: number;
  signupsPerDay: Array<{ day: string; n: number }>;
}

export const onboardingApi = {
  get: () => apiRequest<{ steps: OnboardingStep[]; doneCount: number; total: number }>("/onboarding", A),
};

export const adminBetaApi = {
  overview: () => apiRequest<BetaOverview>("/admin/beta/overview", A),
};

// File: web/src/lib/onboarding-api.ts
// End of file