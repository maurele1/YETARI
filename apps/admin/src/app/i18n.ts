import { cookies, headers } from 'next/headers';
import { createTranslator, isLocale, isMessageKey, resolveLocale } from '@yetari/i18n';
import { COOKIE } from '../lib/session';

/**
 * Server-side translator. The language is the staff member's own choice
 * (saved on the server and mirrored in a cookie at sign-in and in "Mes
 * paramètres"), otherwise the browser's language, otherwise French.
 */
export async function getTranslator() {
  const chosen = (await cookies()).get(COOKIE.lang)?.value;
  const accept = (await headers()).get('accept-language') ?? '';
  const locale = chosen && isLocale(chosen) ? chosen : resolveLocale(accept.split(',').map((p) => p.split(';')[0]?.trim() ?? ''));
  return { locale, lang: (locale === 'en' ? 'en' : 'fr') as 'fr' | 'en', t: createTranslator(locale), has: isMessageKey };
}
