import { CM } from './cm';
import type { CountrySeed } from './types';

export * from './types';
export { CM };

/** All country seeds by ISO code. Only CM exists and is enabled for the pilot. */
export const countrySeeds: Record<string, CountrySeed> = { CM };

/**
 * Static facts used before the database is available (e.g. phone input prefix).
 * The database copy is authoritative at runtime (§3).
 */
export interface CountryFacts {
  code: string;
  currency: 'XAF' | 'XOF';
  phonePrefix: string;
  defaultLocale: 'fr' | 'en';
}

export const countries: Record<string, CountryFacts> = Object.fromEntries(
  Object.values(countrySeeds).map((c) => [
    c.code,
    { code: c.code, currency: c.currency, phonePrefix: c.callingCode, defaultLocale: c.defaultLanguage },
  ]),
);
