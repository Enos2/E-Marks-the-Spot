/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/collections-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls to the server's collections routes (/api/v1/collections) for the website.
 *
 * DETAILED EXPLANATION:
 *   Each function matches one server route (see server/src/modules/collections/collections.ts) and returns typed data. All calls send the member's access token.
 *   This file is separate from lib/endpoints.ts on purpose, so adding collections did not require changing that shared file. The mobile app will get an IDENTICAL copy of
 *   this file when its collections screens are built (keep both copies the same).
 *   Types: Collection (a collection card/detail), CollectionInput (create), CollectionPatch (edit; description null clears it).
 *   setForMark() puts one mark in and/or out of several of the member's collections in one request (used by the "Save to collection" window).
 *
 * CONNECTS TO: lib/api.ts (apiRequest), lib/endpoints.ts (shared types Page, PageParams, PersonSummary, PublicMark, Visibility).
 *
 * AI NOTE: Keep this file free of UI code. A new server route = a new function here.
 */
import { apiRequest } from "./api";
import type { Page, PageParams, PersonSummary, PublicMark, Visibility } from "./endpoints";

const A = { auth: true } as const;

export interface Collection {
  id: string;
  owner: PersonSummary;
  title: string;
  description: string | null;
  visibility: Visibility;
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

export const collectionsApi = {
  mine: (params: PageParams & { markId?: string } = {}) => apiRequest<Page<Collection>>("/collections/mine", { ...A, query: params }),
  byUser: (userId: string, params: PageParams = {}) => apiRequest<Page<Collection>>(`/collections/by-user/${userId}`, { ...A, query: params }),
  get: (id: string) => apiRequest<{ collection: Collection }>(`/collections/${id}`, A),
  marks: (id: string, params: PageParams = {}) => apiRequest<Page<PublicMark>>(`/collections/${id}/marks`, { ...A, query: params }),

  create: (input: CollectionInput) => apiRequest<{ collection: Collection }>("/collections", { ...A, method: "POST", body: input }),
  update: (id: string, patch: CollectionPatch) => apiRequest<{ collection: Collection }>(`/collections/${id}`, { ...A, method: "PATCH", body: patch }),
  remove: (id: string) => apiRequest<{ deleted: boolean }>(`/collections/${id}`, { ...A, method: "DELETE" }),

  addMark: (id: string, markId: string) => apiRequest<{ added: boolean }>(`/collections/${id}/marks`, { ...A, method: "POST", body: { markId } }),
  removeMark: (id: string, markId: string) => apiRequest<{ removed: boolean }>(`/collections/${id}/marks/${markId}`, { ...A, method: "DELETE" }),
  setForMark: (markId: string, change: { add?: string[]; remove?: string[] }) =>
    apiRequest<{ added: number; removed: number }>(`/collections/by-mark/${markId}`, { ...A, method: "POST", body: change }),
};

// File: web/src/lib/collections-api.ts
// End of file