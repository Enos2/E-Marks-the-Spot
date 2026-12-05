/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/feed-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls to the server's feed routes (/api/v1/feed): the ranked Home, Following and Trending lists, the "show less" choices, and what the feed has learned about the member.
 *
 * DETAILED EXPLANATION:
 *   - home(), following(), trending(): each returns {items: [{mark, why}], nextCursor}. "why" is a short, privacy-safe reason ("From someone you follow", "Near you", "Trending now" ...) or null.
 *     home() can take lat and lng (the member's rough location, only when they pressed "Use my location"). The cursor keeps the order stable while scrolling.
 *   - feedback: list the member's "show less" choices, add one, or undo one. Kinds: hide_mark, less_author, less_category, less_tag.
 *   - interests: what the feed learned (top categories and tags) and forget() to erase it.
 *   Separate from lib/endpoints.ts on purpose (that shared file stays unchanged). The mobile app gets an IDENTICAL copy later.
 *
 * CONNECTS TO: lib/api.ts (apiRequest), lib/endpoints.ts (types), server/src/modules/feed/feed.ts.
 */
import { apiRequest } from "./api";
import type { Category, Page, PublicMark } from "./endpoints";

const A = { auth: true } as const;

export interface FeedItem {
  mark: PublicMark;
  /** Short reason this mark is shown, or null. */
  why: string | null;
}

export interface FeedPage {
  items: FeedItem[];
  nextCursor: string | null;
}

export interface FeedParams {
  limit?: number;
  cursor?: string;
  lat?: number;
  lng?: number;
}

export type FeedbackKind = "hide_mark" | "less_author" | "less_category" | "less_tag";

export interface FeedbackChoice {
  kind: FeedbackKind;
  target: string;
}

export interface FeedbackItem extends FeedbackChoice {
  id: string;
  authorUsername: string | null;
  markTitle: string | null;
  createdAt: string;
}

export interface InterestEntry {
  key: string;
  weight: number;
}

export const feedApi = {
  home: (params: FeedParams = {}) => apiRequest<FeedPage>("/feed/home", { ...A, query: params }),
  following: (params: FeedParams = {}) => apiRequest<FeedPage>("/feed/following", { ...A, query: params }),
  trending: (params: FeedParams = {}) => apiRequest<FeedPage>("/feed/trending", { ...A, query: params }),

  feedback: {
    list: () => apiRequest<{ items: FeedbackItem[] }>("/feed/feedback", A),
    add: (choice: FeedbackChoice) => apiRequest<{ saved: boolean }>("/feed/feedback", { ...A, method: "POST", body: choice }),
    undo: (choice: FeedbackChoice) => apiRequest<{ removed: boolean }>("/feed/feedback/undo", { ...A, method: "POST", body: choice }),
  },

  interests: {
    get: () => apiRequest<{ categories: InterestEntry[]; tags: InterestEntry[]; resetAt: string | null }>("/feed/interests", A),
    forget: () => apiRequest<{ forgotten: boolean }>("/feed/interests", { ...A, method: "DELETE" }),
  },
};

export type { Category, Page };

// File: web/src/lib/feed-api.ts
// End of file