/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/ThemeControls.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The two controls for choosing a theme: ThemeToggle (the small sun/moon button in the top bar) and ThemePicker (the grid of theme cards on the Appearance page).
 *
 * DETAILED EXPLANATION:
 *   - ThemeToggle: one tap switches between a light and a dark theme (a light theme goes to Midnight, a dark theme goes to Sunrise). It shows a moon when the
 *     current theme is light and a sun when it is dark.
 *   - ThemePicker: one card per theme with a tiny preview (sidebar, page and accent colours), its name and description, plus an "Auto" card that follows the
 *     device's light/dark setting. The selected card is highlighted. New themes added in lib/themes.ts appear here automatically.
 *   The choice is saved on this device (see lib/themes.ts).
 *
 * CONNECTS TO: lib/theme.tsx (useTheme), components/Icon.tsx, styles/components.css (.theme-card classes).
 *
 * AI NOTE: Keep the cards keyboard-accessible (they are real buttons with aria-pressed).
 */
import { AUTO } from "../lib/themes";
import { useTheme } from "../lib/theme";
import Icon from "./Icon";

export function ThemeToggle() {
  const { theme, toggleScheme } = useTheme();
  const dark = theme.scheme === "dark";
  return (
    <button type="button" className="icon-btn" onClick={toggleScheme} aria-label={dark ? "Switch to a light theme" : "Switch to a dark theme"} title={dark ? "Light theme" : "Dark theme"}>
      <Icon name={dark ? "sun" : "moon"} />
    </button>
  );
}

export function ThemePicker() {
  const { preference, themes, setPreference } = useTheme();
  const light = themes.find((t) => t.scheme === "light");
  const dark = themes.find((t) => t.scheme === "dark");

  return (
    <div className="theme-grid" role="group" aria-label="Choose a theme">
      <button type="button" className={`theme-card${preference === AUTO ? " selected" : ""}`} aria-pressed={preference === AUTO} onClick={() => setPreference(AUTO)}>
        <span className="theme-preview" style={{ background: `linear-gradient(90deg, ${light?.tokens["--bg"] ?? "#fff"} 50%, ${dark?.tokens["--bg"] ?? "#000"} 50%)` }}>
          <span className="theme-preview-side" style={{ background: `linear-gradient(180deg, ${light?.tokens["--sidebar-bg"] ?? "#eee"} 50%, ${dark?.tokens["--sidebar-bg"] ?? "#111"} 50%)` }} />
        </span>
        <strong>Auto</strong>
        <span className="muted small">Follows your device: light by day, dark by night.</span>
      </button>

      {themes.map((t) => (
        <button key={t.id} type="button" className={`theme-card${preference === t.id ? " selected" : ""}`} aria-pressed={preference === t.id} onClick={() => setPreference(t.id)}>
          <span className="theme-preview" style={{ background: t.tokens["--bg"] }}>
            <span className="theme-preview-side" style={{ background: t.tokens["--sidebar-bg"] }} />
            <span className="theme-preview-body">
              <span style={{ background: t.tokens["--surface"] }} />
              <span style={{ background: t.tokens["--brand"] }} />
            </span>
          </span>
          <strong>{t.label}</strong>
          <span className="muted small">{t.description}</span>
        </button>
      ))}
    </div>
  );
}

// File: web/src/components/ThemeControls.tsx
// End of file