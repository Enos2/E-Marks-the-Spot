/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/i18n-core.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The small, pure engine behind the English and Swahili interface: finding a translation, filling in variables, and choosing the first language. No React and no imports, so it is easy to test.
 *
 * DETAILED EXPLANATION:
 *   THE IDEA: the English text in the code IS the key. A screen says t("Mark a spot"); in Swahili the dictionary (lib/i18n-sw.ts) answers "Weka alama mahali"; in English, or for any phrase that has no
 *   translation yet, the English text is shown as it is. So a missing translation can never show a blank or an error.
 *   VARIABLES: a text may contain {name} style gaps, for example "{done} of {total} done"; translate() fills them from the values given. A gap with no value stays visible as {name} (a bug you can see).
 *   Lookups are safe even for words like "constructor" (only the dictionary's own entries are used).
 *   pickInitialLang(): the language the member chose earlier (saved in the browser) wins; otherwise a browser set to Swahili gives Swahili; everything else gives English.
 *
 * USED BY: lib/i18n.tsx (the React provider), components/ErrorBoundary.tsx, tests/unit/i18n.test.ts.
 *
 * AI NOTE: Keep this file free of imports. Never change a key's English text in the code without changing it in the dictionary too (or the translation silently stops applying).
 */
export type Lang = "en" | "sw";

export const LANGS: ReadonlyArray<{ code: Lang; label: string }> = [
  { code: "en", label: "English" },
  { code: "sw", label: "Kiswahili" },
];

export const LANG_STORAGE_KEY = "emts_lang";

export type Vars = Record<string, string | number>;
export type Translate = (text: string, vars?: Vars) => string;

export function interpolate(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match));
}

export function translate(dictionary: Readonly<Record<string, string>>, text: string, vars?: Vars): string {
  const found = Object.prototype.hasOwnProperty.call(dictionary, text) ? dictionary[text] : undefined;
  return interpolate(found ?? text, vars);
}

export function pickInitialLang(stored: string | null, browserLanguage: string | undefined): Lang {
  if (stored === "en" || stored === "sw") return stored;
  return browserLanguage?.toLowerCase().startsWith("sw") ? "sw" : "en";
}

// File: web/src/lib/i18n-core.ts
// End of file