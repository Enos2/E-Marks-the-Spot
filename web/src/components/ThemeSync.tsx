/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/ThemeSync.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Makes the chosen theme follow the member to every device by saving it on their account. It draws nothing.
 *
 * DETAILED EXPLANATION:
 *   - After sign-in it reads the theme saved on the account. If there is one and it differs from this device's choice, this device switches to it.
 *   - After that, every time the member changes the theme here (Appearance page or the sun/moon button) the new choice is saved on the account.
 *   - If the account has no saved theme yet, this device's current choice is saved once.
 *   - When signed out nothing happens: the theme stays a per-device choice (see lib/themes.ts).
 *   - Failures are silent: the theme always works on this device even if the server cannot be reached.
 *
 * CONNECTS TO: lib/theme.tsx (useTheme), lib/auth.tsx (useAuth), lib/preferences-api.ts. Mounted once in main.tsx, inside the AuthProvider.
 *
 * AI NOTE: Do not render UI here and do not mount it twice (it would save the theme twice).
 */
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../lib/auth";
import { preferencesApi } from "../lib/preferences-api";
import { useTheme } from "../lib/theme";

export default function ThemeSync() {
  const { status } = useAuth();
  const { preference, setPreference } = useTheme();
  const [ready, setReady] = useState(false);
  const lastSaved = useRef<string | null>(null);

  useEffect(() => {
    if (status !== "authenticated") {
      setReady(false);
      lastSaved.current = null;
      return;
    }
    let cancelled = false;
    preferencesApi
      .get()
      .then(({ preferences }) => {
        if (cancelled) return;
        const server = preferences.theme;
        lastSaved.current = server;
        if (server && server !== preference) setPreference(server);
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
    // The first read must run once per sign-in; later theme changes are handled by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    if (status !== "authenticated" || !ready) return;
    if (lastSaved.current === preference) return;
    lastSaved.current = preference;
    preferencesApi.update({ theme: preference }).catch(() => undefined);
  }, [preference, status, ready]);

  return null;
}

// File: web/src/components/ThemeSync.tsx
// End of file