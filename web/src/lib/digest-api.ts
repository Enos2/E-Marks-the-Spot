/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/digest-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls to the server's weekly email summary routes (/api/v1/digest).
 *
 * DETAILED EXPLANATION:
 *   get() returns whether the member has the weekly summary on, when the last one was sent and whether their email is verified. set(enabled) turns it on or off (turning it on needs a
 *   verified email). sendTest() sends a sample to the member's own email. unsubscribe(token) is the one-click unsubscribe from the link in an email; it works WITHOUT being signed in.
 *   Separate from lib/endpoints.ts on purpose. The mobile app gets an IDENTICAL copy later.
 *
 * CONNECTS TO: lib/api.ts (apiRequest), server/src/modules/digest/digest.ts.
 */
import { apiRequest } from "./api";

const A = { auth: true } as const;

export interface DigestState {
  enabled: boolean;
  lastSentAt: string | null;
  emailVerified: boolean;
}

export const digestApi = {
  get: () => apiRequest<DigestState>("/digest", A),
  set: (enabled: boolean) => apiRequest<{ enabled: boolean }>("/digest", { ...A, method: "PUT", body: { enabled } }),
  sendTest: () => apiRequest<{ sent: boolean }>("/digest/test", { ...A, method: "POST" }),
  unsubscribe: (token: string) => apiRequest<{ unsubscribed: boolean }>("/digest/unsubscribe", { method: "POST", body: { token } }),
};

// File: web/src/lib/digest-api.ts
// End of file