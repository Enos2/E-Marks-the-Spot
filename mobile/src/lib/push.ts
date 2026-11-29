/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/src/lib/push.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Push notifications on the phone: asks the user for permission, gets this phone's Expo push token, and tells the server about it (or
 *   removes it), so alerts such as "someone nearby needs help", hunt invitations, comments and likes arrive even when the app is closed.
 *
 * DETAILED EXPLANATION:
 *   - registerForPush(): called by auth.tsx after sign-in or when a saved session is restored. It needs a REAL phone (simulators cannot get
 *     tokens), asks for notification permission if not decided yet, creates the Android notification channel, gets the Expo push token and
 *     sends it to the server (usersApi.registerPushToken). Every step is best effort: a refusal or any failure just means "no push", never an error.
 *   - unregisterPush(): called by auth.tsx on logout. It re-reads the same token (no permission pop-up) and removes it from the server so a
 *     signed-out phone no longer receives that person's notifications.
 *   - The notification HANDLER set at the top decides how a notification looks when the app is OPEN (show a banner, no sound).
 *   - Notification TAPS are handled in app/_layout.tsx (it reads the "type" and ids that the server puts in the notification data).
 *   - NOTE: Android Expo Go cannot receive remote push in recent Expo versions; use a development build to test push on Android.
 *   - PRIVACY: the server never puts coordinates or names of people in need in push messages; the app fetches details after sign-in.
 *
 * CONNECTS TO: src/lib/endpoints.ts (usersApi), src/lib/auth.tsx, app/_layout.tsx.
 *
 * AI NOTE: Keep this file free of UI. If the typecheck complains about the handler fields after an Expo upgrade, adjust them to the
 *          current expo-notifications NotificationBehavior type.
 */
import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { usersApi } from "./endpoints";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

/** Returns this phone's Expo push token, or null (simulator, permission refused, unsupported, or any failure). */
export async function getPushToken(askPermission: boolean): Promise<string | null> {
  try {
    if (!Device.isDevice) return null;

    const current = await Notifications.getPermissionsAsync();
    let status = current.status;
    if (status !== "granted" && askPermission) {
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    if (status !== "granted") return null;

    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "E Marks the Spot",
        importance: Notifications.AndroidImportance.HIGH,
      });
    }

    const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
    const projectId = extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const token = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return token.data;
  } catch {
    return null;
  }
}

/** Gets the token (asking permission once) and registers it with the server. Never throws. */
export async function registerForPush(): Promise<string | null> {
  try {
    const token = await getPushToken(true);
    if (!token) return null;
    await usersApi.registerPushToken({ token, platform: Platform.OS === "ios" ? "ios" : "android" });
    return token;
  } catch {
    return null;
  }
}

/** Removes this phone's token from the server (call before signing out). Never throws. */
export async function unregisterPush(): Promise<void> {
  try {
    const token = await getPushToken(false);
    if (token) await usersApi.removePushToken(token);
  } catch {
    // Best effort.
  }
}

// File: mobile/src/lib/push.ts
// End of file