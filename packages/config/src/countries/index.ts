/**
 * Static country facts (not business rules — those live in the Rules
 * center, §16.39). Countries/cities/zones and their enabled flags move to
 * the database in step 1.2 (§3); this file only seeds identity facts.
 */
export interface CountryFacts {
  code: string; // ISO 3166-1 alpha-2
  currency: 'XAF' | 'XOF';
  phonePrefix: string;
  defaultLocale: 'fr' | 'en';
}

export const countries: Record<string, CountryFacts> = {
  CM: { code: 'CM', currency: 'XAF', phonePrefix: '+237', defaultLocale: 'fr' },
};
