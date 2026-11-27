/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app/(tabs)/profile.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Profile tab of the E Marks the Spot mobile app: shows the signed-in account and lets the user sign out.
 *
 * DETAILED EXPLANATION:
 *   - Shows the display name, username, email and, for admin accounts, an "Admin" badge with the role name.
 *   - "Sign out" asks for confirmation first, then calls logout() from useAuth(): the server revokes the session, the refresh
 *     token is erased from the phone's secure storage, and the root layout returns the user to the sign-in screen.
 *   - It also shows which server the app is connected to (API_BASE). This is a development helper: if sign-in says "cannot reach
 *     the server", check that this address is correct for your device (see mobile/.env.example for what to use on an emulator
 *     or a real phone).
 *   - Later this screen will hold profile editing, default privacy for new marks, trusted contacts for the "I am lost"
 *     button, change password, "sign out everywhere", data export and delete-my-account.
 *
 * CONNECTS TO: src/lib/auth.tsx (user, logout), src/lib/api.ts (API_BASE), src/components/ui.tsx.
 *
 * AI NOTE: Hide the "Server" line in production builds before store release.
 */
import { Alert, View } from "react-native";
import { AppText, Badge, Button, Card, Screen } from "../../src/components/ui";
import { API_BASE } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth";
import { spacing } from "../../src/lib/theme";

export default function ProfileScreen() {
  const { user, logout } = useAuth();

  function confirmSignOut() {
    Alert.alert("Sign out", "Do you want to sign out of E Marks the Spot?", [
      { text: "Cancel", style: "cancel" },
      { text: "Sign out", style: "destructive", onPress: () => void logout() },
    ]);
  }

  return (
    <Screen>
      <View style={{ gap: spacing.xs, marginTop: spacing.md }}>
        <AppText variant="title">Profile</AppText>
      </View>

      <Card>
        <AppText variant="heading">{user?.displayName ?? "Explorer"}</AppText>
        <AppText variant="muted">@{user?.username}</AppText>
        <AppText variant="muted">{user?.email}</AppText>
        {user?.isAdmin ? <Badge label={`Admin: ${user.role}`} /> : null}
      </Card>

      <Button title="Sign out" onPress={confirmSignOut} variant="secondary" />

      <AppText variant="hint">Server: {API_BASE}</AppText>
    </Screen>
  );
}

// File: mobile/app/(tabs)/profile.tsx
// End of file