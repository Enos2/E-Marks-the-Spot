/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/collections-api.ts
 * STATUS: UPDATED FILE - adds moderationStatus to Collection, the report() call and the exportMine() call.
 *
 * PURPOSE:
 *   Typed calls to the server's collections routes (/api/v1/collections) for the website.
 *
 * DETAILED EXPLANATION:
 *   Each function matches one server route (see server/src/modules/collections/collections.ts) and returns typed data. All calls send the member's access token.
 *   This file is separate from lib/endpoints.ts on purpose, so adding collections did not require changing that shared file. The mobile app will get an IDENTICAL copy of
 *   this file when its collections screens are built (keep both copies the same).
 *   Types: Collection (a collection card/detail; moderationStatus is "hidden" or "removed" only when a moderator acted, and only the owner can see such a collection),
 *   CollectionInput (create), CollectionPatch (edit; description null clears it), CollectionExport (one collection in the data download).
 *   setForMark() puts one mark in and/or out of several of the member's collections in one request (used by the "Save to collection" window).
 *   report() sends a report about someone else's collection to the moderators. exportMine() returns all of the member's collections (used when downloading their data).
 *
 * CONNECTS TO: lib/api.ts (apiRequest), lib/endpoints.ts (shared types Page, PageParams, PersonSummary, PublicMark, Visibility, Moderation).
 *
 * AI NOTE: Keep this file free of UI code. A new server route = a new function here.
 */
import { apiRequest } from "./api";
import type { Moderation, Page, PageParams, PersonSummary, PublicMark, Visibility } from "./endpoints";

const A = { auth: true } as const;

export interface Collection {
  id: string;
  owner: PersonSummary;
  title: string;
  description: string | null;
  visibility: Visibility;
  /** "ok" normally; "hidden" or "removed" when a moderator acted (only the owner can still see it). */
  moderationStatus: Moderation;
  /** Only counts marks the viewer may see. */
  markCount: number;
  /** Up to 3 photo addresses for the card mosaic. */
  covers: string[];
  /** Only meaningful when the list was requested with markId. */
  containsMark: boolean;
  isMine: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionInput {
  title: string;
  description?: string;
  visibility: Visibility;
}

export interface CollectionPatch {
  title?: string;
  description?: string | null;
  visibility?: Visibility;
}

export interface CollectionExport {
  id: string;
  title: string;
  description: string | null;
  visibility: Visibility;
  moderationStatus: Moderation;
  createdAt: string;
  updatedAt: string;
  marks: Array<{ markId: string; addedAt: string }>;
}

export const collectionsApi = {
  mine: (params: PageParams & { markId?: string } = {}) => apiRequest<Page<Collection>>("/collections/mine", { ...A, query: params }),
  byUser: (userId: string, params: PageParams = {}) => apiRequest<Page<Collection>>(`/collections/by-user/${userId}`, { ...A, query: params }),
  get: (id: string) => apiRequest<{ collection: Collection }>(`/collections/${id}`, A),
  marks: (id: string, params: PageParams = {}) => apiRequest<Page<PublicMark>>(`/collections/${id}/marks`, { ...A, query: params }),
  exportMine: () => apiRequest<{ collections: CollectionExport[] }>("/collections/export", A),

  create: (input: CollectionInput) => apiRequest<{ collection: Collection }>("/collections", { ...A, method: "POST", body: input }),
  update: (id: string, patch: CollectionPatch) => apiRequest<{ collection: Collection }>(`/collections/${id}`, { ...A, method: "PATCH", body: patch }),
  remove: (id: string) => apiRequest<{ deleted: boolean }>(`/collections/${id}`, { ...A, method: "DELETE" }),
  report: (id: string, reason: string) => apiRequest<{ reported: boolean }>(`/collections/${id}/report`, { ...A, method: "POST", body: { reason } }),

  addMark: (id: string, markId: string) => apiRequest<{ added: boolean }>(`/collections/${id}/marks`, { ...A, method: "POST", body: { markId } }),
  removeMark: (id: string, markId: string) => apiRequest<{ removed: boolean }>(`/collections/${id}/marks/${markId}`, { ...A, method: "DELETE" }),
  setForMark: (markId: string, change: { add?: string[]; remove?: string[] }) =>
    apiRequest<{ added: number; removed: number }>(`/collections/by-mark/${markId}`, { ...A, method: "POST", body: change }),
};

// File: web/src/lib/collections-api.ts
// End of file