/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/LanguageSwitch.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   A small drop-down to switch the website between English and Kiswahili.
 *
 * DETAILED EXPLANATION:
 *   Shows the two languages by their own names. The choice applies at once everywhere and is remembered in this browser (see lib/i18n.tsx). It appears in the top bar when signed in, in the top bar of
 *   the public pages and on the sign-in and sign-up screens.
 *
 * CONNECTS TO: lib/i18n.tsx, lib/i18n-core.ts.
 */
import { LANGS, type Lang } from "../lib/i18n-core";
import { useI18n } from "../lib/i18n";

export default function LanguageSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <select
      aria-label={t("Language")}
      value={lang}
      onChange={(event) => setLang(event.target.value as Lang)}
      style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", color: "inherit", font: "inherit", cursor: "pointer" }}
    >
      {LANGS.map((language) => (
        <option key={language.code} value={language.code}>
          {language.label}
        </option>
      ))}
    </select>
  );
}

// File: web/src/components/LanguageSwitch.tsx
// End of file