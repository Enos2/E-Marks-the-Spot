/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app.config.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Expo configuration of the E Marks the Spot mobile app: its name, URL scheme, native identifiers, the plugins it
 *   needs (router, secure storage, location) and the permission texts the phone shows to the user.
 *
 * DETAILED EXPLANATION:
 *   - Expo reads this file when the app starts (npm run dev) or is built. The generator also created an app.json; Expo hands
 *     that file's contents to this function as "config", and we override the fields we care about. Do not delete app.json.
 *   - scheme "emarksthespot" lets links like emarksthespot://hunt/123 open the app (used later for shared marks and hunts).
 *   - PLUGINS:
 *       expo-router        file-based navigation (the app/ folder is the route table)
 *       expo-secure-store  encrypted storage for the refresh token (Keychain on iOS, Keystore on Android)
 *       expo-location      GPS for marking spots and recording footsteps; the text below is what the permission pop-up says
 *   - Only "while using the app" location is requested. Background tracking (for long footstep trails) will be added later
 *     as a separate, clearly explained opt-in, because it is sensitive and drains battery.
 *   - bundleIdentifier / package are the app's unique ids in the Apple and Google stores. "com.emarksthespot.app" is a
 *     PLACEHOLDER: choose the final ids BEFORE the first store release, because they cannot be changed afterwards.
 *
 * AI NOTE: Every new native capability (camera, photos, notifications) needs its plugin and permission text added here.
 *          Never put secrets in this file: its contents are bundled into the app. Public settings use EXPO_PUBLIC_ variables.
 */
import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "E Marks the Spot",
  slug: "e-marks-the-spot",
  scheme: "emarksthespot",
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  plugins: [
    "expo-router",
    "expo-secure-store",
    [
      "expo-location",
      {
        locationWhenInUsePermission:
          "E Marks the Spot uses your location to mark the places you visit and to show where you are on the map.",
      },
    ],
  ],
  ios: {
    ...config.ios,
    bundleIdentifier: "com.emarksthespot.app",
    supportsTablet: true,
  },
  android: {
    ...config.android,
    package: "com.emarksthespot.app",
    permissions: ["ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION"],
  },
});

// File: mobile/app.config.ts
// End of file