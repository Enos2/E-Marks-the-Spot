/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/preferences-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls to the server's preferences routes (/api/v1/preferences): the theme saved on the account and the notification switches.
 *
 * DETAILED EXPLANATION:
 *   get() returns the member's preferences (defaults if they never changed anything). update() changes any subset and returns the full, current preferences.
 *   Used by components/ThemeSync.tsx (theme follows the member across devices) and pages/notification-settings.page.tsx.
 *   Separate from lib/endpoints.ts on purpose (that shared file stays unchanged). The mobile app will get an IDENTICAL copy later.
 *
 * CONNECTS TO: lib/api.ts (apiRequest); server/src/modules/preferences/preferences.ts.
 */
import { apiRequest } from "./api";

const A = { auth: true } as const;

export interface NotificationSwitches {
  likes: boolean;
  comments: boolean;
  reshares: boolean;
  follows: boolean;
  hunts: boolean;
}

export interface Preferences {
  /** A theme id such as "midnight" or "auto"; null if the member never chose one. */
  theme: string | null;
  pushEnabled: boolean;
  notifications: NotificationSwitches;
}

export interface PreferencesPatch {
  theme?: string | null;
  pushEnabled?: boolean;
  notifications?: Partial<NotificationSwitches>;
}

export const preferencesApi = {
  get: () => apiRequest<{ preferences: Preferences }>("/preferences", A),
  update: (patch: PreferencesPatch) => apiRequest<{ preferences: Preferences }>("/preferences", { ...A, method: "PATCH", body: patch }),
};

// File: web/src/lib/preferences-api.ts
// End of file