/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/src/components/ui.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The small library of reusable building blocks (buttons, text fields, cards, text styles, banners, loading screen) that
 *   every screen of the E Marks the Spot mobile app is made from.
 *
 * DETAILED EXPLANATION:
 *   Screens compose these instead of styling raw React Native views, which keeps the whole app visually consistent and keeps
 *   each screen file short. Every component reads its colours from useTheme() (theme.ts), so dark mode works everywhere.
 *
 *   COMPONENTS
 *     Screen        full-screen page container: safe-area padding (notch/status bar), a scroll area, and keyboard avoidance so
 *                   the on-screen keyboard never covers text fields. `scroll={false}` turns the scroll area off.
 *     AppText       text with named styles: title, heading, body, muted, hint, error.
 *     Button        primary / secondary / ghost; shows a spinner while `loading` and ignores taps while disabled or loading
 *                   (prevents double submits). Announced as a "button" to screen readers.
 *     TextField     labelled text input with an optional hint line; accepts every normal TextInput prop (secureTextEntry,
 *                   keyboardType, autoComplete, ...). The label doubles as the accessibility label.
 *     Card          rounded white (or dark) panel with a border.
 *     ErrorBanner   red message box; announced as an alert. Renders nothing when `message` is empty.
 *     Badge         small green pill (for example the "Admin" marker).
 *     LoadingScreen centred spinner with a caption.
 *
 * USED BY: all files in mobile/app/.
 *
 * AI NOTE: Add a new shared component here only if at least two screens need it. Keep these components free of data
 *          fetching and navigation logic; screens own that.
 */
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { radius, spacing, useTheme } from "../lib/theme";

/* ------------------------------------------------------------------ */
/* Screen                                                               */
/* ------------------------------------------------------------------ */

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  const c = useTheme();
  const content = <View style={{ padding: spacing.lg, gap: spacing.lg, flexGrow: 1 }}>{children}</View>;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.background }} edges={["top", "left", "right"]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {scroll ? (
          <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
            {content}
          </ScrollView>
        ) : (
          content
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/* ------------------------------------------------------------------ */
/* Text                                                                 */
/* ------------------------------------------------------------------ */

type TextVariant = "title" | "heading" | "body" | "muted" | "hint" | "error";

export function AppText({ variant = "body", style, children, ...rest }: TextProps & { variant?: TextVariant }) {
  const c = useTheme();
  const variants: Record<TextVariant, TextStyle> = {
    title: { fontSize: 28, fontWeight: "800", color: c.text },
    heading: { fontSize: 20, fontWeight: "700", color: c.text },
    body: { fontSize: 16, color: c.text, lineHeight: 22 },
    muted: { fontSize: 16, color: c.muted, lineHeight: 22 },
    hint: { fontSize: 13, color: c.muted },
    error: { fontSize: 14, color: c.dangerText },
  };
  return (
    <Text {...rest} style={[variants[variant], style]}>
      {children}
    </Text>
  );
}

/* ------------------------------------------------------------------ */
/* Button                                                               */
/* ------------------------------------------------------------------ */

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "ghost";
  loading?: boolean;
  disabled?: boolean;
}

export function Button({ title, onPress, variant = "primary", loading = false, disabled = false }: ButtonProps) {
  const c = useTheme();
  const isDisabled = disabled || loading;
  const background = variant === "primary" ? c.brand : variant === "secondary" ? c.surface : "transparent";
  const foreground = variant === "primary" ? c.onBrand : variant === "secondary" ? c.text : c.muted;
  const borderColor = variant === "secondary" ? c.border : "transparent";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: background,
        borderColor,
        borderWidth: 1,
        borderRadius: radius.md,
        paddingVertical: 14,
        paddingHorizontal: spacing.lg,
        alignItems: "center",
        justifyContent: "center",
        flexDirection: "row",
        gap: spacing.sm,
        opacity: isDisabled ? 0.55 : pressed ? 0.85 : 1,
      })}
    >
      {loading && <ActivityIndicator color={foreground} />}
      <Text style={{ color: foreground, fontWeight: "700", fontSize: 16 }}>{title}</Text>
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* TextField                                                            */
/* ------------------------------------------------------------------ */

interface TextFieldProps extends TextInputProps {
  label: string;
  hint?: string;
}

export function TextField({ label, hint, style, ...rest }: TextFieldProps) {
  const c = useTheme();
  return (
    <View style={{ gap: spacing.xs }}>
      <Text style={{ color: c.text, fontWeight: "700", fontSize: 14 }}>{label}</Text>
      <TextInput
        {...rest}
        accessibilityLabel={label}
        placeholderTextColor={c.muted}
        style={[
          {
            backgroundColor: c.background,
            borderColor: c.border,
            borderWidth: 1,
            borderRadius: radius.md,
            paddingHorizontal: 14,
            paddingVertical: 12,
            fontSize: 16,
            color: c.text,
          },
          style,
        ]}
      />
      {hint ? <AppText variant="hint">{hint}</AppText> : null}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Card, banners, badge, loading                                        */
/* ------------------------------------------------------------------ */

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: c.surface,
          borderColor: c.border,
          borderWidth: 1,
          borderRadius: radius.lg,
          padding: spacing.lg,
          gap: spacing.sm,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function ErrorBanner({ message }: { message: string | null }) {
  const c = useTheme();
  if (!message) return null;
  return (
    <View accessibilityRole="alert" style={{ backgroundColor: c.dangerBg, borderRadius: radius.md, padding: spacing.md }}>
      <AppText variant="error">{message}</AppText>
    </View>
  );
}

export function Badge({ label }: { label: string }) {
  const c = useTheme();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        backgroundColor: c.okBg,
        borderRadius: radius.pill,
        paddingHorizontal: 10,
        paddingVertical: 3,
      }}
    >
      <Text style={{ color: c.okText, fontWeight: "700", fontSize: 12 }}>{label}</Text>
    </View>
  );
}

export function LoadingScreen({ label = "Loading..." }: { label?: string }) {
  const c = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, backgroundColor: c.background }}>
      <ActivityIndicator size="large" color={c.brand} />
      <AppText variant="muted">{label}</AppText>
    </View>
  );
}

// File: mobile/src/components/ui.tsx
// End of file