/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/admin-collections-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls to the moderators' collection tools of the server (/api/v1/collections/admin) for the admin panel.
 *
 * DETAILED EXPLANATION:
 *   list() returns shared (never private) collections, newest first, with an optional search text and moderation filter. moderate() changes a collection's state to ok (visible),
 *   hidden or removed with a written reason; the server closes open reports about it, tells the owner and writes the audit log.
 *   Both calls need an admin role and the content.moderate permission (the server checks it every time).
 *   Separate from lib/endpoints.ts on purpose (that shared file stays unchanged).
 *
 * CONNECTS TO: lib/api.ts (apiRequest), lib/endpoints.ts (types), server/src/modules/admin/admin-collections.ts.
 */
import { apiRequest } from "./api";
import type { Moderation, Page, PageParams, Visibility } from "./endpoints";

const A = { auth: true } as const;

export interface AdminCollectionRow {
  id: string;
  title: string;
  snippet: string | null;
  visibility: Visibility;
  moderation: Moderation;
  owner: string;
  markCount: number;
  createdAt: string;
}

export const adminCollectionsApi = {
  list: (params: PageParams & { q?: string; moderation?: Moderation } = {}) => apiRequest<Page<AdminCollectionRow>>("/collections/admin", { ...A, query: params }),
  moderate: (id: string, status: Moderation, reason: string) =>
    apiRequest<{ ok: boolean; status: Moderation; resolvedReports: number }>(`/collections/admin/${id}/moderate`, { ...A, method: "POST", body: { status, reason } }),
};

// File: web/src/lib/admin-collections-api.ts
// End of file