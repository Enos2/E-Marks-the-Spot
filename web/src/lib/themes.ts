/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/themes.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The theme system of the website: the list of themes (Heritage, Sunrise, Midnight), the colour "tokens" each one defines, and the functions that
 *   choose, remember and apply a theme.
 *
 * DETAILED EXPLANATION:
 *   HOW THEMES WORK: every colour and shadow in the website's CSS is a variable such as var(--bg), var(--brand) or var(--sidebar-bg). A theme is simply
 *   a table of values for those variables. applyTheme() writes the table onto the <html> element, so the whole site changes at once, with no page reload
 *   and no component needing to know which theme is active.
 *   THE THREE THEMES (from the design mockups):
 *     Heritage  light  forest-green sidebar, maroon accents, warm cream content
 *     Sunrise   light  cream sidebar, amber accents
 *     Midnight  dark   deep navy with amber accents
 *   PREFERENCE: a person chooses a theme id or "auto" ("auto" follows the device: Sunrise in light mode, Midnight in dark mode). The choice is saved on
 *   this device only (localStorage key "emts.theme"); it is not a secret. Later it can also be saved in the account (a small server change).
 *   HOW TO ADD A NEW THEME: copy one object in THEMES, give it a new id, label, description and scheme ("light" or "dark"), and change the values.
 *   EVERY theme must define EVERY token below (a missing one would keep the previous theme's value). Nothing else needs editing: the Appearance page and
 *   the top-bar toggle pick it up automatically.
 *   TOKEN GROUPS: page and surface colours, text, brand/accent, status colours (danger, ok, warn), sidebar, top bar, form inputs, logo colours,
 *   illustration colours (--art-*) and shadows.
 *
 * USED BY: lib/theme.tsx (provider), main.tsx (applies the theme before the first paint), components/ThemeControls.tsx, pages/appearance.page.tsx.
 *
 * AI NOTE: Keep the token names stable: styles/global.css, styles/components.css and styles/marks.css all use them. Contrast matters: text on
 *          --brand must use --on-brand, and links use --link (a darker or lighter shade of the brand colour).
 */

export interface ThemeDefinition {
  id: string;
  label: string;
  description: string;
  scheme: "light" | "dark";
  tokens: Record<string, string>;
}

/** "auto" or the id of a theme. */
export type ThemePreference = string;
export const AUTO = "auto";
export const DEFAULT_LIGHT_ID = "sunrise";
export const DEFAULT_DARK_ID = "midnight";
const STORAGE_KEY = "emts.theme";

const SHARED = {
  "--radius": "16px",
  "--radius-lg": "24px",
  "--max-width": "1180px",
};

export const THEMES: ThemeDefinition[] = [
  {
    id: "heritage",
    label: "Heritage",
    description: "Forest green and maroon on warm cream.",
    scheme: "light",
    tokens: {
      ...SHARED,
      "--bg": "#f2e8d7",
      "--bg-2": "#eadcc3",
      "--surface": "#fbf5ea",
      "--surface-2": "#f5ecda",
      "--text": "#2c1d16",
      "--muted": "#6e5b4d",
      "--border": "#e3d5bb",
      "--brand": "#8f1d2c",
      "--brand-dark": "#741522",
      "--on-brand": "#ffffff",
      "--link": "#8f1d2c",
      "--accent": "#b42318",
      "--on-accent": "#ffffff",
      "--danger-bg": "#f8dedb",
      "--danger-text": "#8f1d2c",
      "--ok-bg": "#e3ecd6",
      "--ok-text": "#355b2c",
      "--warn-bg": "#f8e8c2",
      "--warn-text": "#7a5200",
      "--sidebar-bg": "#123c35",
      "--sidebar-text": "#f3ead8",
      "--sidebar-muted": "#b6c9bf",
      "--sidebar-hover": "rgba(255,255,255,0.09)",
      "--sidebar-active-bg": "#8f1d2c",
      "--sidebar-active-text": "#ffffff",
      "--sidebar-border": "rgba(255,255,255,0.12)",
      "--topbar-bg": "rgba(251,245,234,0.85)",
      "--input-bg": "#f7efe0",
      "--focus-ring": "rgba(143,29,44,0.3)",
      "--logo-pin": "#c22c40",
      "--logo-peak": "#e0a93b",
      "--logo-spot": "#e0485c",
      "--art-sky-1": "#f3d9b0",
      "--art-sky-2": "#f8ecd4",
      "--art-sun": "#f2b34a",
      "--art-m1": "#8fa07a",
      "--art-m2": "#58745f",
      "--art-m3": "#2f4d44",
      "--art-tree": "#1f3b34",
      "--shadow": "0 1px 2px rgba(60,35,10,0.06), 0 12px 30px rgba(80,50,20,0.12)",
      "--shadow-lg": "0 24px 60px rgba(60,35,10,0.22)",
    },
  },
  {
    id: "sunrise",
    label: "Sunrise",
    description: "Bright cream with warm amber.",
    scheme: "light",
    tokens: {
      ...SHARED,
      "--bg": "#f8efdd",
      "--bg-2": "#f2e3c6",
      "--surface": "#fffaf0",
      "--surface-2": "#fbf0da",
      "--text": "#2e2012",
      "--muted": "#7a6650",
      "--border": "#ecdcbc",
      "--brand": "#e9a236",
      "--brand-dark": "#cf8a1b",
      "--on-brand": "#2d1c00",
      "--link": "#a86500",
      "--accent": "#d6452d",
      "--on-accent": "#ffffff",
      "--danger-bg": "#fbe0d8",
      "--danger-text": "#a52a14",
      "--ok-bg": "#e5efd3",
      "--ok-text": "#3a5f22",
      "--warn-bg": "#fdecc4",
      "--warn-text": "#7a5200",
      "--sidebar-bg": "#fdf6e6",
      "--sidebar-text": "#2e2012",
      "--sidebar-muted": "#8a7458",
      "--sidebar-hover": "rgba(233,162,54,0.16)",
      "--sidebar-active-bg": "#e9a236",
      "--sidebar-active-text": "#2d1c00",
      "--sidebar-border": "#eddcb8",
      "--topbar-bg": "rgba(255,250,240,0.84)",
      "--input-bg": "#fbf3df",
      "--focus-ring": "rgba(233,162,54,0.4)",
      "--logo-pin": "#e09a2a",
      "--logo-peak": "#c9831a",
      "--logo-spot": "#d98b1f",
      "--art-sky-1": "#ffd89a",
      "--art-sky-2": "#fff1d6",
      "--art-sun": "#ffb347",
      "--art-m1": "#e8b47a",
      "--art-m2": "#c98f55",
      "--art-m3": "#9b6a3b",
      "--art-tree": "#6b4a28",
      "--shadow": "0 1px 2px rgba(80,50,10,0.06), 0 12px 30px rgba(120,80,20,0.13)",
      "--shadow-lg": "0 24px 60px rgba(120,80,20,0.22)",
    },
  },
  {
    id: "midnight",
    label: "Midnight",
    description: "Deep navy with glowing amber. Easy on the eyes at night.",
    scheme: "dark",
    tokens: {
      ...SHARED,
      "--bg": "#0d1220",
      "--bg-2": "#0a0e1a",
      "--surface": "#151b2c",
      "--surface-2": "#1b2338",
      "--text": "#eaeef8",
      "--muted": "#9aa5bd",
      "--border": "#26304a",
      "--brand": "#f0a928",
      "--brand-dark": "#dd9617",
      "--on-brand": "#1a1100",
      "--link": "#f6b93b",
      "--accent": "#ff5a6a",
      "--on-accent": "#ffffff",
      "--danger-bg": "#3a1a22",
      "--danger-text": "#ff9aa6",
      "--ok-bg": "#12301f",
      "--ok-text": "#7ee0a1",
      "--warn-bg": "#3a2d0d",
      "--warn-text": "#fcd34d",
      "--sidebar-bg": "#10162a",
      "--sidebar-text": "#e6ebf7",
      "--sidebar-muted": "#8d98b3",
      "--sidebar-hover": "rgba(255,255,255,0.06)",
      "--sidebar-active-bg": "rgba(240,169,40,0.18)",
      "--sidebar-active-text": "#f6b93b",
      "--sidebar-border": "#1e2742",
      "--topbar-bg": "rgba(21,27,44,0.86)",
      "--input-bg": "#10162a",
      "--focus-ring": "rgba(240,169,40,0.4)",
      "--logo-pin": "#f0a928",
      "--logo-peak": "#f0a928",
      "--logo-spot": "#f0a928",
      "--art-sky-1": "#1a2340",
      "--art-sky-2": "#7a4a3e",
      "--art-sun": "#f0a928",
      "--art-m1": "#3b4666",
      "--art-m2": "#263050",
      "--art-m3": "#151b30",
      "--art-tree": "#0b101f",
      "--shadow": "0 1px 2px rgba(0,0,0,0.4), 0 14px 34px rgba(0,0,0,0.45)",
      "--shadow-lg": "0 28px 70px rgba(0,0,0,0.6)",
    },
  },
];

export function getTheme(id: string): ThemeDefinition | undefined {
  return THEMES.find((theme) => theme.id === id);
}

export function prefersDark(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** Turns a preference ("auto" or a theme id) into a theme. Unknown ids fall back to "auto". */
export function resolveTheme(preference: ThemePreference, systemDark: boolean): ThemeDefinition {
  if (preference !== AUTO) {
    const chosen = getTheme(preference);
    if (chosen) return chosen;
  }
  return getTheme(systemDark ? DEFAULT_DARK_ID : DEFAULT_LIGHT_ID)!;
}

export function loadPreference(): ThemePreference {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? AUTO;
  } catch {
    return AUTO;
  }
}

export function savePreference(preference: ThemePreference): void {
  try {
    localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Private browsing can block storage; the theme still works for this visit.
  }
}

/** Writes the theme's tokens onto <html> so every style on the page changes at once. */
export function applyTheme(theme: ThemeDefinition): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(theme.tokens)) root.style.setProperty(name, value);
  root.dataset["theme"] = theme.id;
  root.style.colorScheme = theme.scheme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme.tokens["--bg"] ?? "#ffffff");
}

/** Called once before the first paint (main.tsx) so there is no flash of the wrong theme. */
export function initTheme(): void {
  applyTheme(resolveTheme(loadPreference(), prefersDark()));
}

// File: web/src/lib/themes.ts
// End of file