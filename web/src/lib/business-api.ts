/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/business-api.ts
 * STATUS: UPDATED FILE - FIXES the type error found by "npm run typecheck": DirectoryParams is now a "type" alias instead of an interface, so it can be passed as a query object (the project rule written in lib/endpoints.ts).
 *
 * PURPOSE:
 *   Typed calls to the server's Places routes (/api/v1/business) and to the moderators' business tools (/api/v1/admin/business).
 *
 * DETAILED EXPLANATION:
 *   PUBLIC (no sign-in; these calls do NOT send the member's token): directory(params), sponsoredHunts(), bySlug(slug), sponsorOfHunt(huntId).
 *   OWNER (signed in): mine(), myHunts(), create(input), update(id, input), remove(id), report(id, reason), requestSponsor(id, huntId, message), sponsorships(id), withdrawSponsor(huntId).
 *   MODERATORS (content.moderate): adminApi.list(status), review(id, decision), sponsorships(), reviewSponsorship(huntId, decision).
 *   Separate from lib/endpoints.ts on purpose. The mobile app gets an IDENTICAL copy later.
 *
 * CONNECTS TO: lib/api.ts (apiRequest), server/src/modules/business and admin-business.
 *
 * AI NOTE: Any object passed as "query" must have a "type" alias (not an interface), or TypeScript reports a missing index signature.
 */
import { apiRequest } from "./api";

const A = { auth: true } as const;

export type BusinessCategory = "food" | "stay" | "activity" | "guide" | "shop" | "transport" | "other";
export type ListingStatus = "pending" | "approved" | "rejected" | "suspended";

export const BUSINESS_CATEGORY_LABEL: Record<BusinessCategory, string> = {
  food: "Food and drink",
  stay: "Places to stay",
  activity: "Activities and tours",
  guide: "Guides",
  shop: "Shops",
  transport: "Transport",
  other: "Other",
};
export const BUSINESS_CATEGORY_EMOJI: Record<BusinessCategory, string> = { food: "🍽️", stay: "🏕️", activity: "🧗", guide: "🧭", shop: "🛍️", transport: "🚐", other: "📍" };

export interface BusinessSummary {
  id: string;
  slug: string;
  name: string;
  category: BusinessCategory;
  description: string;
  addressText: string | null;
  lat: number;
  lng: number;
  featured: boolean;
  distanceM: number | null;
}

export interface BusinessDetail extends BusinessSummary {
  phone: string | null;
  website: string | null;
  openingHours: string | null;
  sponsoredHunts: Array<{ id: string; title: string; message: string | null }>;
}

export interface MyBusiness extends BusinessSummary {
  phone: string | null;
  website: string | null;
  openingHours: string | null;
  status: ListingStatus;
  reviewNote: string | null;
  listedUntil: string | null;
  createdAt: string;
}

export interface BusinessInput {
  name: string;
  category: BusinessCategory;
  description: string;
  addressText?: string;
  lat: number;
  lng: number;
  phone?: string;
  website?: string;
  openingHours?: string;
}

export type DirectoryParams = {
  category?: BusinessCategory;
  q?: string;
  lat?: number;
  lng?: number;
  radiusKm?: 5 | 10 | 25 | 50;
  limit?: number;
  offset?: number;
};

export interface SponsoredHunt {
  huntId: string;
  title: string;
  message: string | null;
  businessName: string;
  businessSlug: string;
}

export interface Sponsorship {
  huntId: string;
  title: string;
  message: string | null;
  status: "pending" | "approved" | "rejected";
}

export interface AdminBusiness extends MyBusiness {
  phone: string | null;
  paymentReference: string | null;
  ownerUsername: string;
  openReports: number;
}

export type ReviewDecision =
  | { decision: "approve"; months: number; featured?: boolean; paymentReference?: string }
  | { decision: "reject"; reason: string }
  | { decision: "suspend"; reason: string }
  | { decision: "reinstate" }
  | { decision: "extend"; months: number; paymentReference?: string }
  | { decision: "feature"; featured: boolean }
  | { decision: "dismiss_reports" };

export const businessApi = {
  directory: (params: DirectoryParams = {}) => apiRequest<{ items: BusinessSummary[]; hasMore: boolean }>("/business", { query: params }),
  sponsoredHunts: () => apiRequest<{ items: SponsoredHunt[] }>("/business/sponsored-hunts"),
  bySlug: (slug: string) => apiRequest<{ business: BusinessDetail }>(`/business/by-slug/${slug}`),
  sponsorOfHunt: (huntId: string) => apiRequest<{ sponsor: { businessName: string; businessSlug: string; message: string | null } | null }>(`/business/hunt/${huntId}`),

  mine: () => apiRequest<{ items: MyBusiness[] }>("/business/mine", A),
  myHunts: () => apiRequest<{ items: Array<{ id: string; title: string; status: string }> }>("/business/my-hunts", A),
  create: (input: BusinessInput) => apiRequest<{ business: MyBusiness; message: string }>("/business", { ...A, method: "POST", body: input }),
  update: (id: string, input: Partial<BusinessInput>) => apiRequest<{ business: MyBusiness; message: string }>(`/business/${id}`, { ...A, method: "PATCH", body: input }),
  remove: (id: string) => apiRequest<{ deleted: boolean }>(`/business/${id}`, { ...A, method: "DELETE" }),
  report: (id: string, reason: string) => apiRequest<{ reported: boolean }>(`/business/${id}/report`, { ...A, method: "POST", body: { reason } }),
  requestSponsor: (id: string, huntId: string, message?: string) =>
    apiRequest<{ requested: boolean; message: string }>(`/business/${id}/sponsor-hunt`, { ...A, method: "POST", body: { huntId, ...(message ? { message } : {}) } }),
  sponsorships: (id: string) => apiRequest<{ items: Sponsorship[] }>(`/business/${id}/sponsorships`, A),
  withdrawSponsor: (huntId: string) => apiRequest<{ removed: boolean }>(`/business/sponsorships/${huntId}`, { ...A, method: "DELETE" }),
};

export const adminBusinessApi = {
  list: (status: ListingStatus | "all") => apiRequest<{ items: AdminBusiness[] }>("/admin/business", { ...A, query: { status } }),
  review: (id: string, decision: ReviewDecision) =>
    apiRequest<{ status: ListingStatus; listedUntil: string | null; featured: boolean; openReports: number }>(`/admin/business/${id}/review`, { ...A, method: "POST", body: decision }),
  sponsorships: () => apiRequest<{ items: Array<{ huntId: string; huntTitle: string; message: string | null; businessName: string; ownerUsername: string; createdAt: string }> }>("/admin/business/sponsorships", A),
  reviewSponsorship: (huntId: string, decision: "approve" | "reject") => apiRequest<{ status: string }>(`/admin/business/sponsorships/${huntId}/review`, { ...A, method: "POST", body: { decision } }),
};

// File: web/src/lib/business-api.ts
// End of file