/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app/_layout.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The root of the E Marks the Spot mobile app. It wraps the whole app in the auth provider and decides, based on whether
 *   the user is signed in, which part of the app is shown: the sign-in screens or the main tabs.
 *
 * DETAILED EXPLANATION:
 *   EXPO ROUTER: every file inside the app/ folder is a screen, and folders in round brackets such as (auth) and (tabs) are
 *   "groups" that organise screens without adding anything to the address. _layout.tsx is the wrapper around all screens.
 *
 *   AuthGate (below) watches the session state from useAuth():
 *     - loading        -> shows a spinner (the app is checking secure storage for a saved session)
 *     - anonymous      -> if the user is not already on a sign-in/register screen, send them to /login
 *     - authenticated  -> if the user is on a sign-in/register screen, send them to /home
 *   Because this runs whenever the status changes, signing in or out moves the user to the right place automatically; the
 *   individual screens never need to navigate after login or logout.
 *
 *   SECURITY NOTE: this gate only decides what to SHOW. The real protection is the API server, which checks the access
 *   token on every request. Never treat a hidden screen as a secured screen.
 *
 *   StatusBar style="auto" makes the phone's status bar text light or dark to match the theme.
 *
 * CONNECTS TO: src/lib/auth.tsx (AuthProvider, useAuth), app/(auth)/*, app/(tabs)/*, src/components/ui.tsx (LoadingScreen).
 *
 * AI NOTE: Keep AuthProvider outermost. Admin-only screens will later need an extra check of user.isAdmin.
 */
import { useEffect } from "react";
import { Slot, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { LoadingScreen } from "../src/components/ui";
import { AuthProvider, useAuth } from "../src/lib/auth";

function AuthGate() {
  const { status } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (status === "loading") return;
    const inAuthGroup = segments[0] === "(auth)";
    if (status === "anonymous" && !inAuthGroup) {
      router.replace("/login");
    } else if (status === "authenticated" && inAuthGroup) {
      router.replace("/home");
    }
  }, [status, segments, router]);

  if (status === "loading") return <LoadingScreen label="Starting E Marks the Spot..." />;
  return <Slot />;
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="auto" />
      <AuthGate />
    </AuthProvider>
  );
}

// File: mobile/app/_layout.tsx
// End of file