import React, { useMemo, useState } from "react";
import { LocaleContext } from "../../src/context/localeContext";
import {
  loadLocale,
  resolveLocale,
  setCurrentLocale,
  SUPPORTED_LOCALES,
  translate,
} from "../../src/i18n";

// Loaded up front, so rendering in any language stays synchronous.
await Promise.all(SUPPORTED_LOCALES.map(loadLocale));

// LocaleProvider without its preferences and browser globals. Call
// setCurrentLocale("en") after a test that reads translations outside React.
export const LocaleTestProvider = ({
  language: initialLanguage,
  children,
}: {
  language: string;
  children: React.ReactNode;
}) => {
  const [language, setLanguage] = useState(initialLanguage);
  const locale = resolveLocale(language);
  setCurrentLocale(locale);
  const value = useMemo(
    () => ({
      locale,
      language,
      setLanguage,
      t: (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
        translate(locale, key, params),
    }),
    [locale, language],
  );
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
};
