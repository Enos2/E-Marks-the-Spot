/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/appearance.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Appearance page (/appearance): where a person chooses how E Marks the Spot looks.
 *
 * DETAILED EXPLANATION:
 *   Shows every theme as a card with a small preview (Heritage, Sunrise, Midnight, and "Auto" which follows the device). Choosing a card changes the whole
 *   website at once. The choice is remembered on this device. The page is public, so visitors without an account can also pick a theme. The future Settings
 *   page will link here. New themes added in lib/themes.ts appear automatically.
 *
 * CONNECTS TO: components/ThemeControls.tsx, lib/theme.tsx, components/ui.tsx.
 */
import { PageHeader } from "../components/ui";
import { ThemePicker } from "../components/ThemeControls";
import { useTheme } from "../lib/theme";
import type { PageRoute } from "../lib/page-registry";

export const route: PageRoute = { path: "/appearance", access: "public", title: "Appearance" };

export default function AppearancePage() {
  const { theme } = useTheme();
  return (
    <>
      <PageHeader title="Appearance" subtitle={`Choose how E Marks the Spot looks. Now showing: ${theme.label}.`} />
      <ThemePicker />
      <p className="muted small" style={{ marginTop: 18 }}>
        Your choice is saved on this device. More themes are coming.
      </p>
    </>
  );
}

// File: web/src/pages/appearance.page.tsx
// End of file