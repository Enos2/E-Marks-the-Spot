/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/src/lib/theme.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The visual identity of the E Marks the Spot mobile app in one place: the colour palettes (light and dark), the spacing
 *   scale and the corner-radius scale. It matches the website's look (teal brand colour, rose-red "X" accent).
 *
 * DETAILED EXPLANATION:
 *   - Two palettes are defined, `light` and `dark`. The hook useTheme() reads the phone's current appearance setting
 *     (React Native's useColorScheme) and returns the matching palette, so the whole app switches theme automatically when the
 *     user changes their phone to dark mode.
 *   - Components NEVER hard-code colours. They call `const c = useTheme()` and use c.text, c.brand, c.border and so on. This
 *     is what keeps every screen consistent and makes future re-branding a one-file change.
 *   - `spacing` and `radius` are fixed scales (4, 8, 12, 16, 24, 32 / 8, 12, 16, pill). Using them instead of random numbers
 *     keeps margins and rounded corners uniform.
 *
 * USED BY: mobile/src/components/ui.tsx and every screen under mobile/app/.
 *
 * AI NOTE: Add new colours to BOTH palettes (the Palette interface forces this). Keep contrast readable: text on brand
 *          buttons uses `onBrand`, never plain white, because the dark-theme brand colour is light.
 */
import { useColorScheme } from "react-native";

export interface Palette {
  brand: string;
  onBrand: string;
  accent: string;
  background: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  dangerBg: string;
  dangerText: string;
  okBg: string;
  okText: string;
}

const light: Palette = {
  brand: "#0f766e",
  onBrand: "#ffffff",
  accent: "#e11d48",
  background: "#f4f7f6",
  surface: "#ffffff",
  text: "#12211f",
  muted: "#5b6b68",
  border: "#dbe4e1",
  dangerBg: "#fdecee",
  dangerText: "#9f1239",
  okBg: "#e6f6f0",
  okText: "#065f46",
};

const dark: Palette = {
  brand: "#14b8a6",
  onBrand: "#04201d",
  accent: "#fb7185",
  background: "#0c1514",
  surface: "#13201e",
  text: "#e8f1ef",
  muted: "#9bb0ab",
  border: "#233532",
  dangerBg: "#3a1520",
  dangerText: "#fda4af",
  okBg: "#0f2e26",
  okText: "#6ee7b7",
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;

/** Returns the colour palette that matches the phone's current light/dark setting. */
export function useTheme(): Palette {
  const scheme = useColorScheme();
  return scheme === "dark" ? dark : light;
}

// File: mobile/src/lib/theme.ts
// End of file