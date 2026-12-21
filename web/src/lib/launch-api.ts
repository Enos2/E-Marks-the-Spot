/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/launch-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls for the closed-beta features: accepting the Terms, invite codes, the support inbox (member and team) and "My data".
 *
 * DETAILED EXPLANATION:
 *   legalApi: status() says whether the signed-in member accepted the CURRENT version of the Terms; accept() records it.
 *   invitesApi: required() asks whether sign-up needs an invite code; check(code) tells the server a code (it keeps it in a short-lived secure cookie that the sign-up request then carries).
 *   adminInvitesApi (system.manage): list(), create(count, note, days), revoke(code).
 *   supportApi: create(), mine(), get(id), reply(id, body), close(id).     adminSupportApi: list(status), get(id), reply(id, body), setStatus(id, status).
 *   myDataApi: get() returns the JSON document of the member's data from the newer features.
 *   Separate from lib/endpoints.ts on purpose; an identical copy goes to the mobile app later. Types used as query objects must be "type" aliases.
 *
 * CONNECTS TO: lib/api.ts, server modules legal, invites, support and mydata.
 */
import { apiRequest } from "./api";

const A = { auth: true } as const;

export interface ConsentStatus {
  currentVersion: string;
  accepted: boolean;
  acceptedAt: string | null;
}

export const legalApi = {
  status: () => apiRequest<ConsentStatus>("/legal/status", A),
  accept: (version?: string) => apiRequest<ConsentStatus>("/legal/accept", { ...A, method: "POST", body: version ? { version } : {} }),
};

export const invitesApi = {
  required: () => apiRequest<{ required: boolean }>("/invites/required"),
  check: (code: string) => apiRequest<{ ok: boolean; required: boolean }>("/invites/check", { method: "POST", body: { code } }),
};

export interface InviteItem {
  code: string;
  note: string | null;
  createdAt: string;
  expiresAt: string;
  usedBy: string | null;
  status: "unused" | "used" | "revoked" | "expired";
}

export const adminInvitesApi = {
  list: () => apiRequest<{ required: boolean; items: InviteItem[] }>("/admin/invites", A),
  create: (count: number, note: string, days: number) => apiRequest<{ codes: string[] }>("/admin/invites", { ...A, method: "POST", body: { count, days, ...(note ? { note } : {}) } }),
  revoke: (code: string) => apiRequest<{ revoked: boolean }>(`/admin/invites/${code}/revoke`, { ...A, method: "POST" }),
};

export type TicketCategory = "bug" | "question" | "safety" | "account" | "other";
export type TicketStatus = "open" | "answered" | "closed";

export const TICKET_CATEGORY_LABEL: Record<TicketCategory, string> = {
  bug: "Something is broken",
  question: "A question",
  safety: "A safety concern",
  account: "My account",
  other: "Something else",
};

export interface Ticket {
  id: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  username?: string;
}

export interface ThreadMessage {
  id: string;
  authorKind: "member" | "staff";
  body: string;
  createdAt: string;
}

export interface Thread {
  ticket: Ticket;
  messages: ThreadMessage[];
}

export const supportApi = {
  create: (input: { category: TicketCategory; subject: string; body: string }) => apiRequest<{ id: string; message: string }>("/support", { ...A, method: "POST", body: input }),
  mine: () => apiRequest<{ items: Ticket[] }>("/support/mine", A),
  get: (id: string) => apiRequest<Thread>(`/support/${id}`, A),
  reply: (id: string, body: string) => apiRequest<{ sent: boolean }>(`/support/${id}/reply`, { ...A, method: "POST", body: { body } }),
  close: (id: string) => apiRequest<{ closed: boolean }>(`/support/${id}/close`, { ...A, method: "POST" }),
};

export const adminSupportApi = {
  list: (status: TicketStatus | "all") => apiRequest<{ items: Array<Ticket & { username: string; messages: number }> }>("/admin/support", { ...A, query: { status } }),
  get: (id: string) => apiRequest<Thread>(`/admin/support/${id}`, A),
  reply: (id: string, body: string) => apiRequest<{ sent: boolean }>(`/admin/support/${id}/reply`, { ...A, method: "POST", body: { body } }),
  setStatus: (id: string, status: TicketStatus) => apiRequest<{ status: TicketStatus }>(`/admin/support/${id}/status`, { ...A, method: "POST", body: { status } }),
};

export const myDataApi = {
  get: () => apiRequest<Record<string, unknown>>("/my-data", A),
};

// File: web/src/lib/launch-api.ts
// End of file