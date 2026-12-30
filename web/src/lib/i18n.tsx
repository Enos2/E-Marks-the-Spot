/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/i18n.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The React side of the English and Swahili interface: remembers the chosen language and gives every component a translate function, t().
 *
 * DETAILED EXPLANATION:
 *   - I18nProvider (mounted in main.tsx) holds the language. The first visit follows the browser language (Swahili for a Swahili browser, otherwise English); a choice made with the language switch is
 *     saved in this browser (localStorage "emts_lang") and wins from then on. It also sets <html lang="en"> or <html lang="sw"> so screen readers and the browser's own tools use the right language.
 *   - useI18n() gives {lang, setLang, t}. In a component: const { t } = useI18n(); then t("Mark a spot") or t("{done} of {total} done", { done, total }). English is the default and the fallback.
 *   - Outside a provider (a test, or a crash very early) useI18n() still works and simply returns English.
 *   See lib/i18n-core.ts (the engine) and lib/i18n-sw.ts (the Swahili texts and how to add more).
 *
 * CONNECTS TO: lib/i18n-core.ts, lib/i18n-sw.ts, components/LanguageSwitch.tsx, main.tsx and every translated component.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { LANG_STORAGE_KEY, pickInitialLang, translate, type Lang, type Translate } from "./i18n-core";
import { SW_DICTIONARY } from "./i18n-sw";

interface I18nValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: Translate;
}

const english: I18nValue = { lang: "en", setLang: () => undefined, t: (text, vars) => translate({}, text, vars) };
const Context = createContext<I18nValue | null>(null);

function initialLang(): Lang {
  try {
    return pickInitialLang(window.localStorage.getItem(LANG_STORAGE_KEY), window.navigator.language);
  } catch {
    return "en";
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // The choice just will not be remembered.
    }
  }, []);

  const t = useCallback<Translate>((text, vars) => translate(lang === "sw" ? SW_DICTIONARY : {}, text, vars), [lang]);
  const value = useMemo<I18nValue>(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(Context) ?? english;
}

// File: web/src/lib/i18n.tsx
// End of file