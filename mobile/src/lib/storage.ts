/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/src/lib/storage.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The ONLY place the mobile app saves anything sensitive on the phone. It stores the long-lived refresh token in the
 *   phone's encrypted secure storage.
 *
 * DETAILED EXPLANATION:
 *   WHY A REFRESH TOKEN IS STORED: access tokens last only 15 minutes. The refresh token lets the app quietly get a new
 *   access token, so the user does not have to sign in every time they open the app.
 *
 *   WHERE IT IS STORED: expo-secure-store uses the iOS Keychain and the Android Keystore (hardware-backed encryption).
 *   It is NOT stored in AsyncStorage or any plain file, because those can be read from a lost or rooted phone.
 *
 *   keychainAccessible = AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY means:
 *     - readable after the phone has been unlocked once since boot (so the app can refresh in the background), and
 *     - never included in phone backups or moved to another device. A stolen backup cannot hand over a session.
 *
 *   The server ROTATES the refresh token on every use. api.ts therefore saves the new token each time it refreshes, and
 *   deletes it when the server says it is invalid or when the user signs out.
 *
 *   Every function swallows storage errors on purpose: a storage failure must never crash the app. Worst case the user
 *   signs in again.
 *
 * USED BY: mobile/src/lib/api.ts (and through it, auth.tsx).
 *
 * AI NOTE: Do not store passwords, access tokens or personal data here. Do not add a second storage place for secrets.
 *          Secure-store keys may only contain letters, numbers, ".", "-" and "_".
 */
import * as SecureStore from "expo-secure-store";

const REFRESH_TOKEN_KEY = "emts.refresh_token";

const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export async function saveRefreshToken(token: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, token, OPTIONS);
  } catch (err) {
    console.warn("Could not save the session securely. You may need to sign in again next time.", err);
  }
}

export async function loadRefreshToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(REFRESH_TOKEN_KEY, OPTIONS);
  } catch {
    return null;
  }
}

export async function clearRefreshToken(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY, OPTIONS);
  } catch {
    // Nothing to do: if it cannot be deleted it cannot be read either.
  }
}

// File: mobile/src/lib/storage.ts
// End of file