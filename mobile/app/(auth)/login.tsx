/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app/(auth)/login.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Sign-in screen of the E Marks the Spot mobile app.
 *
 * DETAILED EXPLANATION:
 *   - One field for "email or username" and one for the password (the server accepts either identifier).
 *   - Pressing "Sign in" (or the keyboard's Go key) calls login() from useAuth(). On success the session is stored (access
 *     token in memory, refresh token in encrypted secure storage) and the root layout automatically moves the user to the
 *     main tabs, so this screen does not navigate by itself.
 *   - Errors from the server are shown in a red banner. The server gives the same generic message for a wrong password, an
 *     unknown account and a temporarily locked account, so this screen never reveals which accounts exist.
 *   - The button is disabled while the request runs, so a double tap cannot send two requests.
 *   - Input hints (autoCapitalize off, autoComplete, textContentType) let the phone's password manager fill the form.
 *
 * CONNECTS TO: src/lib/auth.tsx (login), src/lib/api.ts (describeError), src/components/ui.tsx, app/(auth)/register.tsx.
 *
 * AI NOTE: Never log or store the password. Do not store tokens here; api.ts and storage.ts own that.
 */
import { useState } from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { AppText, Button, ErrorBanner, Screen, TextField } from "../../src/components/ui";
import { describeError } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth";
import { spacing, useTheme } from "../../src/lib/theme";

export default function LoginScreen() {
  const { login } = useAuth();
  const c = useTheme();

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const canSubmit = identifier.trim().length >= 3 && password.length > 0;

  async function onSubmit() {
    if (!canSubmit || busy) return;
    setError(null);
    setBusy(true);
    try {
      await login(identifier.trim(), password);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <View style={{ gap: spacing.sm, marginTop: spacing.xl }}>
        <AppText variant="title">Welcome back</AppText>
        <AppText variant="muted">Sign in to see the places you have marked.</AppText>
      </View>

      <ErrorBanner message={error} />

      <TextField
        label="Email or username"
        value={identifier}
        onChangeText={setIdentifier}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        textContentType="username"
        returnKeyType="next"
      />

      <TextField
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="password"
        textContentType="password"
        returnKeyType="go"
        onSubmitEditing={onSubmit}
      />

      <Button title="Sign in" onPress={onSubmit} loading={busy} disabled={!canSubmit} />

      <View style={{ flexDirection: "row", justifyContent: "center", gap: spacing.xs }}>
        <AppText variant="muted">New here?</AppText>
        <Link href="/register" style={{ color: c.brand, fontWeight: "700", fontSize: 16 }}>
          Create an account
        </Link>
      </View>
    </Screen>
  );
}

// File: mobile/app/(auth)/login.tsx
// End of file