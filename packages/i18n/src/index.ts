/**
 * Translations for every product (§2, §12.5, §12.8).
 *
 * - French is the default and the reference catalogue: every key exists in fr.json.
 * - Languages are data: a JSON file per language plus an entry in languages.json.
 *   Only languages marked "ready" (100 % translated and reviewed, checked in CI)
 *   can be enabled for users, per country, from the admin.
 * - A missing key never shows a raw identifier: it falls back to the country
 *   default language, then French, and is reported through `onMissingKey`.
 */
import fr from './locales/fr.json';
import manifest from './locales/languages.json';
import { localeFiles } from './locales/index.generated';

export type MessageKey = keyof typeof fr;
export type Locale = string;
export type MessageParams = Record<string, string | number>;

export interface LanguageInfo {
  code: string;
  name: string;
  status: 'ready' | 'prepared';
  reviewed: boolean;
  rtl: boolean;
}

export const defaultLocale: Locale = manifest.defaultLanguage;
export const languages: readonly LanguageInfo[] = manifest.languages as LanguageInfo[];

/** Languages that may be offered to users (complete and reviewed). Enabling per country happens in the admin. */
export const supportedLocales: readonly Locale[] = languages
  .filter((l) => l.status === 'ready' && l.reviewed && !l.rtl)
  .map((l) => l.code);

export const catalogs: Readonly<Record<Locale, Partial<Record<MessageKey, string>>>> = localeFiles;

export function isLocale(value: string): boolean {
  return supportedLocales.includes(value);
}

export function languageName(code: string): string {
  return languages.find((l) => l.code === code)?.name ?? code;
}

/**
 * Picks the first offered locale from device/browser tags (e.g. "en-CM"),
 * within `allowed` (the country's enabled languages), else `fallback`.
 */
export function resolveLocale(
  tags: readonly string[],
  allowed: readonly Locale[] = supportedLocales,
  fallback: Locale = defaultLocale,
): Locale {
  for (const tag of tags) {
    const lower = tag.toLowerCase();
    const exact = allowed.find((a) => a.toLowerCase() === lower);
    if (exact) return exact;
    const base = lower.split(/[-_]/)[0] ?? '';
    if (allowed.includes(base)) return base;
  }
  return allowed.includes(fallback) ? fallback : (allowed[0] ?? defaultLocale);
}

export type Translate = (key: MessageKey, params?: MessageParams) => string;

let missingKeyReporter: ((key: string, locale: Locale) => void) | null = null;
/** Lets each app report missing keys to the team (Sentry later). */
export function onMissingKey(reporter: ((key: string, locale: Locale) => void) | null): void {
  missingKeyReporter = reporter;
}

function interpolate(text: string, params?: MessageParams): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

/**
 * Translator for `locale`, falling back to `fallback` (the country default
 * language) and then French. Unknown locales fall back the same way.
 */
export function createTranslator(locale: Locale, fallback: Locale = defaultLocale): Translate {
  const chain = [catalogs[locale], catalogs[fallback], catalogs[defaultLocale]].filter(
    (c): c is Partial<Record<MessageKey, string>> => Boolean(c),
  );
  return (key, params) => {
    for (const [i, catalog] of chain.entries()) {
      const text = catalog[key];
      if (text !== undefined && text !== '') {
        if (i > 0) missingKeyReporter?.(key, locale);
        return interpolate(text, params);
      }
    }
    missingKeyReporter?.(key, locale);
    // Unreachable for typed keys (fr.json defines them all); never show the raw key.
    return '';
  };
}

/** Share of French keys translated in `locale` (0–1). Used by the CI check and the admin language screen. */
export function completeness(locale: Locale): number {
  const keys = Object.keys(fr);
  const catalog = catalogs[locale] ?? {};
  const done = keys.filter((k) => {
    const v = catalog[k as MessageKey];
    return typeof v === 'string' && v.trim() !== '';
  }).length;
  return keys.length === 0 ? 1 : done / keys.length;
}

/** Whether a language may be enabled for users in a country (§12.8). */
export function canEnableLanguage(code: string): boolean {
  const info = languages.find((l) => l.code === code);
  return Boolean(info && info.status === 'ready' && info.reviewed && !info.rtl && completeness(code) === 1);
}

/** Whether `key` exists in the reference catalogue (e.g. to translate an API error code). */
export function isMessageKey(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(fr, key);
}
