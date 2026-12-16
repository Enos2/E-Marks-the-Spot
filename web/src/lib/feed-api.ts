/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/feed-api.ts
 * STATUS: UPDATED FILE - FIXES the type errors found by "npm run typecheck": FeedParams and SearchParams are now "type" aliases instead of interfaces, so they can be passed as query objects (the project rule written in lib/endpoints.ts).
 *
 * PURPOSE:
 *   Typed calls to the server's feed routes (/api/v1/feed): the ranked Home, Following, Trending and Search lists, the "show less" choices, and what the feed has learned about the member.
 *
 * DETAILED EXPLANATION:
 *   - home(), following(), trending(), search(): each returns {items: [{mark, why}], nextCursor}. "why" is a short, privacy-safe reason ("From someone you follow", "Near you",
 *     "Trending now" ...) or null (always null for search). home() can take lat and lng (the member's rough location, only when they pressed "Use my location"). The cursor keeps the
 *     order stable while scrolling. search() needs q (2+ letters) and may take category and tag.
 *   - events(): reports which marks were shown and opened (anonymous counters on the server). Used by lib/feed-events.ts.
 *   - feedback: list the member's "show less" choices, add one, or undo one. Kinds: hide_mark, less_author, less_category, less_tag.
 *   - interests: what the feed learned plus the member's explicit picks; setExplicit() saves picks, skip() dismisses the question, forget() erases the LEARNED part.
 *   Separate from lib/endpoints.ts on purpose (that shared file stays unchanged). The mobile app gets an IDENTICAL copy later.
 *
 * CONNECTS TO: lib/api.ts (apiRequest), lib/endpoints.ts (types), server/src/modules/feed/feed.ts.
 *
 * AI NOTE: Any object passed as "query" must have a "type" alias (not an interface), or TypeScript reports a missing index signature.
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

export type FeedParams = {
  limit?: number;
  cursor?: string;
  lat?: number;
  lng?: number;
};

export type SearchParams = {
  q: string;
  limit?: number;
  cursor?: string;
  category?: Category;
  tag?: string;
};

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

export interface InterestsInfo {
  categories: InterestEntry[];
  tags: InterestEntry[];
  explicit: { categories: string[]; tags: string[] };
  pickerDone: boolean;
  needsPicker: boolean;
  resetAt: string | null;
}

export const feedApi = {
  home: (params: FeedParams = {}) => apiRequest<FeedPage>("/feed/home", { ...A, query: params }),
  following: (params: FeedParams = {}) => apiRequest<FeedPage>("/feed/following", { ...A, query: params }),
  trending: (params: FeedParams = {}) => apiRequest<FeedPage>("/feed/trending", { ...A, query: params }),
  search: (params: SearchParams) => apiRequest<FeedPage>("/feed/search", { ...A, query: params }),

  events: (events: { impressions: string[]; opens: string[] }) => apiRequest<{ accepted: boolean }>("/feed/events", { ...A, method: "POST", body: events }),

  feedback: {
    list: () => apiRequest<{ items: FeedbackItem[] }>("/feed/feedback", A),
    add: (choice: FeedbackChoice) => apiRequest<{ saved: boolean }>("/feed/feedback", { ...A, method: "POST", body: choice }),
    undo: (choice: FeedbackChoice) => apiRequest<{ removed: boolean }>("/feed/feedback/undo", { ...A, method: "POST", body: choice }),
  },

  interests: {
    get: () => apiRequest<InterestsInfo>("/feed/interests", A),
    setExplicit: (picks: { categories: string[]; tags: string[] }) => apiRequest<{ saved: boolean }>("/feed/interests/explicit", { ...A, method: "PUT", body: picks }),
    skip: () => apiRequest<{ skipped: boolean }>("/feed/interests/skip", { ...A, method: "POST" }),
    forget: () => apiRequest<{ forgotten: boolean }>("/feed/interests", { ...A, method: "DELETE" }),
  },
};

export type { Category, Page };

// File: web/src/lib/feed-api.ts
// End of file