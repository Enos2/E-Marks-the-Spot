/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app/(tabs)/home.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Home tab of the E Marks the Spot mobile app. It greets the user and contains the first working piece of the core
 *   feature: finding exactly where you are standing (the spot you are about to mark).
 *
 * DETAILED EXPLANATION:
 *   "Find my location" flow, all on the phone:
 *     1. Asks the user for permission to use their location WHILE the app is open (a standard system pop-up showing the text
 *        configured in app.config.ts).
 *     2. If granted, reads the current GPS position with high accuracy.
 *     3. Shows the latitude, longitude and the accuracy in metres, so the user can see how precise the fix is.
 *   If permission is refused the screen explains how to enable it in the phone settings. Any other failure (GPS off, no
 *   signal) shows a friendly message and the user can try again.
 *
 *   The "Mark this spot" button is visible but disabled on purpose: saving a mark needs the marks API, which will be built in
 *   the server's next module. When that exists, the button will send the coordinates, a title, optional photos, the
 *   visibility (private by default) and the transport mode to the server.
 *
 *   PRIVACY: the location is read only when the user taps the button, is kept only in this screen's memory, and is NOT sent
 *   anywhere yet.
 *
 * CONNECTS TO: expo-location, src/lib/auth.tsx (greeting), src/components/ui.tsx, src/lib/theme.ts.
 *
 * AI NOTE: Never read the location silently in the background from this screen. Footstep recording (a series of positions)
 *          will be a separate, explicit "Record my trail" mode with its own permission explanation.
 */
import { useState } from "react";
import { View } from "react-native";
import * as Location from "expo-location";
import { AppText, Button, Card, Screen } from "../../src/components/ui";
import { useAuth } from "../../src/lib/auth";
import { spacing } from "../../src/lib/theme";

type LocationState =
  | { status: "idle" }
  | { status: "locating" }
  | { status: "ready"; lat: number; lng: number; accuracy: number | null }
  | { status: "denied" }
  | { status: "error" };

export default function HomeScreen() {
  const { user } = useAuth();
  const [location, setLocation] = useState<LocationState>({ status: "idle" });

  async function findMyLocation() {
    setLocation({ status: "locating" });
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        setLocation({ status: "denied" });
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setLocation({
        status: "ready",
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy: position.coords.accuracy,
      });
    } catch {
      setLocation({ status: "error" });
    }
  }

  return (
    <Screen>
      <View style={{ gap: spacing.xs, marginTop: spacing.md }}>
        <AppText variant="title">Hello, {user?.displayName ?? "explorer"} 👋</AppText>
        <AppText variant="muted">Ready to mark a new spot?</AppText>
      </View>

      <Card>
        <AppText variant="heading">📍 Mark this spot</AppText>
        <AppText variant="muted">Find exactly where you are standing, then keep it as a memory.</AppText>

        {location.status === "ready" && (
          <View style={{ gap: spacing.xs, marginVertical: spacing.sm }}>
            <AppText variant="body">Latitude: {location.lat.toFixed(5)}</AppText>
            <AppText variant="body">Longitude: {location.lng.toFixed(5)}</AppText>
            <AppText variant="hint">
              {location.accuracy !== null ? `Accurate to about ${Math.round(location.accuracy)} metres` : "Accuracy unknown"}
            </AppText>
          </View>
        )}

        {location.status === "denied" && (
          <AppText variant="error">
            Location permission was refused. To mark spots, allow location for this app in your phone settings, then try again.
          </AppText>
        )}

        {location.status === "error" && (
          <AppText variant="error">Could not get your location. Make sure GPS is on and you have a signal, then try again.</AppText>
        )}

        <Button
          title={location.status === "ready" ? "Refresh my location" : "Find my location"}
          onPress={findMyLocation}
          loading={location.status === "locating"}
        />
        <Button title="Mark this spot (coming soon)" onPress={() => undefined} variant="secondary" disabled />
        <AppText variant="hint">Saving marks arrives with the marks server module. Your location is not sent anywhere yet.</AppText>
      </Card>

      <Card>
        <AppText variant="heading">Coming next</AppText>
        <AppText variant="muted">👣 Footstep trails and transport mode</AppText>
        <AppText variant="muted">📸 Photos, likes, comments and reshares</AppText>
        <AppText variant="muted">🆘 The "I am lost" button for instant help</AppText>
      </Card>
    </Screen>
  );
}

// File: mobile/app/(tabs)/home.tsx
// End of file