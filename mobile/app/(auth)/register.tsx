/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app/(auth)/register.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Create-account screen of the E Marks the Spot mobile app.
 *
 * DETAILED EXPLANATION:
 *   - Collects email, username, display name, password and a password confirmation.
 *   - validateRegister() repeats the server's simple rules (username pattern, 10+ character password, matching passwords) so
 *     people get instant feedback. The SERVER remains the real authority: it also rejects common or weak passwords and
 *     usernames/emails that are already taken, and its message is shown in the red banner.
 *   - On success the account is created and the user is signed in at once (tokens stored securely by api.ts). The root layout
 *     then moves the user to the main tabs automatically.
 *   - New accounts are private by default: nothing is shared until the user chooses to share it.
 *
 * CONNECTS TO: src/lib/auth.tsx (register), src/lib/api.ts (describeError), src/components/ui.tsx, app/(auth)/login.tsx.
 *
 * AI NOTE: Never log or store the password. Keep the client-side rules in sync with the server's zod schema in
 *          server/src/modules/auth/auth.ts.
 */
import { useState } from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { AppText, Button, ErrorBanner, Screen, TextField } from "../../src/components/ui";
import { describeError } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth";
import { spacing, useTheme } from "../../src/lib/theme";

interface RegisterValues {
  email: string;
  username: string;
  displayName: string;
  password: string;
  confirm: string;
}

function validateRegister(v: RegisterValues): string | null {
  if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) return "Please enter a valid email address.";
  if (!/^[A-Za-z0-9_]{3,30}$/.test(v.username.trim())) {
    return "Username must be 3-30 characters: letters, numbers and underscores only.";
  }
  if (v.displayName.trim().length < 1 || v.displayName.trim().length > 60) {
    return "Display name must be between 1 and 60 characters.";
  }
  if (v.password.length < 10) return "Password must be at least 10 characters long.";
  if (v.password !== v.confirm) return "The two passwords do not match.";
  return null;
}

export default function RegisterScreen() {
  const { register } = useAuth();
  const c = useTheme();

  const [values, setValues] = useState<RegisterValues>({ email: "", username: "", displayName: "", password: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function update(field: keyof RegisterValues, value: string) {
    setValues((prev) => ({ ...prev, [field]: value }));
  }

  async function onSubmit() {
    if (busy) return;
    setError(null);

    const problem = validateRegister(values);
    if (problem) {
      setError(problem);
      return;
    }

    setBusy(true);
    try {
      await register({
        email: values.email.trim(),
        username: values.username.trim(),
        displayName: values.displayName.trim(),
        password: values.password,
      });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <View style={{ gap: spacing.sm, marginTop: spacing.xl }}>
        <AppText variant="title">Create your account</AppText>
        <AppText variant="muted">Start marking the places that matter to you. Your marks stay private until you choose to share them.</AppText>
      </View>

      <ErrorBanner message={error} />

      <TextField
        label="Email"
        value={values.email}
        onChangeText={(t) => update("email", t)}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
      />

      <TextField
        label="Username"
        value={values.username}
        onChangeText={(t) => update("username", t)}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username-new"
        textContentType="username"
        hint="3-30 characters: letters, numbers and underscores."
      />

      <TextField
        label="Display name"
        value={values.displayName}
        onChangeText={(t) => update("displayName", t)}
        autoComplete="name"
        textContentType="name"
      />

      <TextField
        label="Password"
        value={values.password}
        onChangeText={(t) => update("password", t)}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        hint="At least 10 characters. Avoid common passwords and your own name."
      />

      <TextField
        label="Confirm password"
        value={values.confirm}
        onChangeText={(t) => update("confirm", t)}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={onSubmit}
      />

      <Button title="Create account" onPress={onSubmit} loading={busy} />

      <View style={{ flexDirection: "row", justifyContent: "center", gap: spacing.xs }}>
        <AppText variant="muted">Already have an account?</AppText>
        <Link href="/login" style={{ color: c.brand, fontWeight: "700", fontSize: 16 }}>
          Sign in
        </Link>
      </View>
    </Screen>
  );
}

// File: mobile/app/(auth)/register.tsx
// End of file