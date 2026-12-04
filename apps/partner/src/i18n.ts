import { getLocales } from 'expo-localization';
import { createTranslator, resolveLocale } from '@yetari/i18n';

// Device language for now; the in-app language picker arrives in step 1.3 (§12.8).
export const locale = resolveLocale(getLocales().map((l) => l.languageTag));
export const t = createTranslator(locale);
