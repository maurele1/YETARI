import { describe, expect, it } from 'vitest';
import { catalogs, createTranslator, resolveLocale, supportedLocales } from '../src';

describe('catalogs', () => {
  const frKeys = Object.keys(catalogs.fr).sort();
  it.each(supportedLocales)('%s has exactly the French keys, all non-empty', (locale) => {
    expect(Object.keys(catalogs[locale]).sort()).toEqual(frKeys);
    for (const value of Object.values(catalogs[locale])) expect(value.trim()).not.toBe('');
  });
});

describe('resolveLocale', () => {
  it('defaults to French', () => expect(resolveLocale([])).toBe('fr'));
  it('picks English from en-CM', () => expect(resolveLocale(['en-CM'])).toBe('en'));
  it('skips unsupported tags', () => expect(resolveLocale(['de-DE', 'en'])).toBe('en'));
});

describe('createTranslator', () => {
  it('translates', () => {
    expect(createTranslator('fr')('common.settings')).toBe('Paramètres');
    expect(createTranslator('en')('common.settings')).toBe('Settings');
  });
});
