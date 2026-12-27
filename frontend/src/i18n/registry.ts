import type { Locale as DateLocale } from "date-fns";
import { en as upstreamEn, type LocaleMessages } from "./locales/en";
import { en as sitesEn, type SitesMessages } from "./sites/en";

// Sites-only text is kept apart from upstream's locale files.
export const en = { ...upstreamEn, ...sitesEn };
export type TranslationKey = keyof typeof en;

type LocaleResources = {
  messages: LocaleMessages & SitesMessages;
  dateLocale?: DateLocale;
};

type LocaleDefinition = {
  label: string;
  languageCode: string;
  load: () => Promise<LocaleResources>;
};

export const LOCALES = {
  en: {
    label: "English",
    languageCode: "en",
    load: async () => ({ messages: en }),
  },
  fr: {
    label: "Français",
    languageCode: "fr-FR",
    load: async () => {
      const [{ fr: messages }, { fr: sites }, { fr: dateLocale }] =
        await Promise.all([
          import("./locales/fr"),
          import("./sites/fr"),
          import("date-fns/locale/fr"),
        ]);
      return { messages: { ...messages, ...sites }, dateLocale };
    },
  },
  es: {
    label: "Español",
    languageCode: "es-ES",
    load: async () => {
      const [{ es: messages }, { es: sites }, { es: dateLocale }] =
        await Promise.all([
          import("./locales/es"),
          import("./sites/es"),
          import("date-fns/locale/es"),
        ]);
      return { messages: { ...messages, ...sites }, dateLocale };
    },
  },
  de: {
    label: "Deutsch",
    languageCode: "de-DE",
    load: async () => {
      const [{ de: messages }, { de: sites }, { de: dateLocale }] =
        await Promise.all([
          import("./locales/de"),
          import("./sites/de"),
          import("date-fns/locale/de"),
        ]);
      return { messages: { ...messages, ...sites }, dateLocale };
    },
  },
  ja: {
    label: "日本語",
    languageCode: "ja-JP",
    load: async () => {
      const [{ ja: messages }, { ja: sites }, { ja: dateLocale }] =
        await Promise.all([
          import("./locales/ja"),
          import("./sites/ja"),
          import("date-fns/locale/ja"),
        ]);
      return { messages: { ...messages, ...sites }, dateLocale };
    },
  },
  "zh-CN": {
    label: "简体中文",
    languageCode: "zh-CN",
    load: async () => {
      const [{ zhCN: messages }, { zhCN: sites }, { zhCN: dateLocale }] =
        await Promise.all([
          import("./locales/zh-CN"),
          import("./sites/zh-CN"),
          import("date-fns/locale/zh-CN"),
        ]);
      return { messages: { ...messages, ...sites }, dateLocale };
    },
  },
} satisfies Record<string, LocaleDefinition>;

export type Locale = keyof typeof LOCALES;

const loaded: Partial<Record<Locale, LocaleResources>> = {
  en: { messages: en },
};
const pending = new Map<Locale, Promise<void>>();

export const getLocaleResources = (
  locale: Locale,
): LocaleResources | undefined => loaded[locale];

export const isLocaleLoaded = (locale: Locale): boolean =>
  loaded[locale] !== undefined;

export const loadLocale = (locale: Locale): Promise<void> => {
  if (isLocaleLoaded(locale)) return Promise.resolve();
  let request = pending.get(locale);
  if (!request) {
    request = LOCALES[locale]
      .load()
      .then((resources) => {
        loaded[locale] = resources;
      })
      .finally(() => pending.delete(locale));
    pending.set(locale, request);
  }
  return request;
};
