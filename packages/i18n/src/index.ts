/**
 * Minimal i18n core (fr default, en). Step 1.3 adds the language picker,
 * server-side preferredLanguage, extra locales (pt, es) and the full
 * completeness CI check (§12.8).
 */
import fr from './locales/fr.json';
import en from './locales/en.json';

export const defaultLocale = 'fr' as const;
export const supportedLocales = ['fr', 'en'] as const;
export type Locale = (typeof supportedLocales)[number];
export type MessageKey = keyof typeof fr;

export const catalogs: Record<Locale, Record<MessageKey, string>> = { fr, en };

export function isLocale(value: string): value is Locale {
  return (supportedLocales as readonly string[]).includes(value);
}

/** Picks the first supported locale from a list of device/browser tags; French otherwise. */
export function resolveLocale(tags: readonly string[]): Locale {
  for (const tag of tags) {
    const base = tag.toLowerCase().split(/[-_]/)[0] ?? '';
    if (isLocale(base)) return base;
  }
  return defaultLocale;
}

export type Translate = (key: MessageKey) => string;

export function createTranslator(locale: Locale): Translate {
  const catalog = catalogs[locale];
  return (key) => catalog[key] ?? catalogs[defaultLocale][key] ?? key;
}
