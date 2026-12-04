import { loadScopeOptions } from './scope-data';

export interface ScopeOption {
  value: string; // "PLATFORM|*", "COUNTRY|CM", "CITY|<id>"
  label: string;
}

/** Scope choices and readable names for grants (platform, each country, each city). */
export async function scopeChoices(lang: 'fr' | 'en', platformLabel: string) {
  const { countries } = await loadScopeOptions();
  const options: ScopeOption[] = [{ value: 'PLATFORM|*', label: platformLabel }];
  for (const c of countries) {
    options.push({ value: `COUNTRY|${c.code}`, label: lang === 'en' ? c.nameEn : c.nameFr });
    for (const city of c.cities) {
      options.push({ value: `CITY|${city.id}`, label: `— ${lang === 'en' ? city.nameEn : city.nameFr}` });
    }
  }
  const label = (scopeType: string, scopeId: string) =>
    (options.find((o) => o.value === `${scopeType}|${scopeId}`)?.label ?? scopeId).replace(/^— /, '');
  return { options, label };
}
