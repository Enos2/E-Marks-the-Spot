/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app.config.ts
 * STATUS: UPDATED FILE - adds the photo/camera picker, push notifications and the Google Maps key for Android builds.
 *
 * PURPOSE:
 *   The Expo configuration of the E Marks the Spot mobile app: its name, URL scheme, native identifiers, the plugins it needs and the
 *   permission texts the phone shows to the user.
 *
 * DETAILED EXPLANATION:
 *   - Expo reads this file when the app starts (npm run dev) or is built. The generator also created an app.json; Expo hands that file's contents to
 *     this function as "config", and we override the fields we care about. Do not delete app.json.
 *   - scheme "emarksthespot" lets links like emarksthespot://hunt/123 open the app (shared marks and hunts).
 *   PLUGINS
 *     expo-router         file-based navigation (the app/ folder is the route table)
 *     expo-secure-store   encrypted storage for the refresh token (Keychain on iOS, Keystore on Android)
 *     expo-location       GPS for marking spots, footstep trails, hunts and the help button (only "while using the app")
 *     expo-image-picker   choosing or taking photos for marks, avatars and hunt proof; the texts below are what the permission pop-ups say
 *     expo-notifications  push notifications (help alerts, hunt invitations, comments, likes); accent colour = brand teal
 *   MAPS: react-native-maps works in Expo Go as is. For STORE BUILDS on Android you need a Google Maps API key: put it in
 *   EXPO_PUBLIC_GOOGLE_MAPS_API_KEY (mobile/.env). It is read below. Restrict that key to your app in the Google Cloud console.
 *   Background location is NOT requested. A long trail recorded with the screen off will be added later as a separate, clearly explained opt-in.
 *   bundleIdentifier / package are the app's unique ids in the Apple and Google stores. "com.emarksthespot.app" is a PLACEHOLDER: choose the
 *   final ids BEFORE the first store release, because they cannot be changed afterwards.
 *
 * AI NOTE: Every new native capability needs its plugin and permission text added here. Never put secrets in this file: its contents are
 *          bundled into the app. Public settings use EXPO_PUBLIC_ variables.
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
          "E Marks the Spot uses your location to mark the places you visit, to show where you are on the map, and to verify treasure hunt finds.",
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: "E Marks the Spot needs your photos so you can add pictures to the places you mark.",
        cameraPermission: "E Marks the Spot needs the camera so you can take pictures of the places you mark.",
      },
    ],
    ["expo-notifications", { color: "#0f766e" }],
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
    config: {
      googleMaps: { apiKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY },
    },
  },
});

// File: mobile/app.config.ts
// End of file