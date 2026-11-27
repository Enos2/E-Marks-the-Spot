/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app/index.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The very first address of the E Marks the Spot mobile app ("/"). It shows nothing itself; it immediately forwards the
 *   user to the right place.
 *
 * DETAILED EXPLANATION:
 *   When the app opens, Expo Router starts at "/". This screen redirects to /home if a session is active, otherwise to /login.
 *   While the session check is still running it renders nothing (the root layout is already showing the loading spinner).
 *   The root layout's AuthGate keeps the user in the correct area afterwards, so this file is only the entry hop.
 *
 * CONNECTS TO: app/_layout.tsx, src/lib/auth.tsx.
 *
 * AI NOTE: Do not add content to this screen. The real home screen is app/(tabs)/home.tsx.
 */
import { Redirect } from "expo-router";
import { useAuth } from "../src/lib/auth";

export default function Index() {
  const { status } = useAuth();
  if (status === "loading") return null;
  return <Redirect href={status === "authenticated" ? "/home" : "/login"} />;
}

// File: mobile/app/index.tsx
// End of file