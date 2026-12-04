import { headers } from 'next/headers';
import { createTranslator, resolveLocale } from '@yetari/i18n';

/** Server-side translator from Accept-Language (language picker arrives in step 1.3). */
export async function getTranslator() {
  const accept = (await headers()).get('accept-language') ?? '';
  const locale = resolveLocale(accept.split(',').map((p) => p.split(';')[0]?.trim() ?? ''));
  return { locale, t: createTranslator(locale) };
}
