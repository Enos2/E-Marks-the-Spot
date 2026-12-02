/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/theme.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   React access to the theme system: a provider that holds the person's theme choice and the hook useTheme() that every page and component can call.
 *
 * DETAILED EXPLANATION:
 *   useTheme() returns:
 *     preference     what the person chose: a theme id, or "auto"
 *     theme          the theme that is actually active (for "auto": decided by the device's light/dark setting)
 *     themes         the list of all themes (for the Appearance page)
 *     setPreference  choose a theme (saved on this device and applied immediately)
 *     toggleScheme   the quick sun/moon button: from a light theme go to Midnight, from a dark theme go to Sunrise
 *   In "auto" mode the provider listens to the device's colour setting, so the website follows it live (for example when the phone switches to dark at night).
 *
 * CONNECTS TO: lib/themes.ts (the themes and the apply/save functions), main.tsx (wraps the app).
 *
 * AI NOTE: Do not apply theme colours anywhere else; always go through this provider.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AUTO,
  DEFAULT_DARK_ID,
  DEFAULT_LIGHT_ID,
  THEMES,
  applyTheme,
  getTheme,
  loadPreference,
  prefersDark,
  resolveTheme,
  savePreference,
  type ThemeDefinition,
  type ThemePreference,
} from "./themes";

interface ThemeContextValue {
  preference: ThemePreference;
  theme: ThemeDefinition;
  themes: ThemeDefinition[];
  setPreference: (preference: ThemePreference) => void;
  toggleScheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => loadPreference());
  const [systemDark, setSystemDark] = useState<boolean>(() => prefersDark());

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const theme = useMemo(() => resolveTheme(preference, systemDark), [preference, systemDark]);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const setPreference = useCallback((next: ThemePreference) => {
    const valid = next === AUTO || getTheme(next) ? next : AUTO;
    savePreference(valid);
    setPreferenceState(valid);
  }, []);

  const toggleScheme = useCallback(() => {
    setPreference(theme.scheme === "dark" ? DEFAULT_LIGHT_ID : DEFAULT_DARK_ID);
  }, [theme.scheme, setPreference]);

  const value = useMemo<ThemeContextValue>(
    () => ({ preference, theme, themes: THEMES, setPreference, toggleScheme }),
    [preference, theme, setPreference, toggleScheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>");
  return ctx;
}

// File: web/src/lib/theme.tsx
// End of file