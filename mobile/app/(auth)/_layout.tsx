/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app/(auth)/_layout.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Layout for the signed-out part of the E Marks the Spot mobile app: the Sign-in and Create-account screens.
 *
 * DETAILED EXPLANATION:
 *   The (auth) folder is a route group: its screens (login.tsx, register.tsx) appear at /login and /register. This layout
 *   puts them in a simple navigation stack (so "back" works between them) and hides the default top bar, because each
 *   screen draws its own heading with the app's styling.
 *
 * CONNECTS TO: app/_layout.tsx (decides when this group is shown), app/(auth)/login.tsx, app/(auth)/register.tsx.
 *
 * AI NOTE: Add forgot-password and verify-email screens to this folder when the server supports them.
 */
import { Stack } from "expo-router";

export default function AuthLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}

// File: mobile/app/(auth)/_layout.tsx
// End of file