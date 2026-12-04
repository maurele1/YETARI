import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canEnableLanguage,
  catalogs,
  completeness,
  createTranslator,
  languages,
  onMissingKey,
  resolveLocale,
  supportedLocales,
} from '../src';

describe('catalogs', () => {
  const frKeys = Object.keys(catalogs.fr ?? {}).sort();
  it.each(supportedLocales)('%s (enabled-capable) has exactly the French keys, all non-empty', (locale) => {
    expect(Object.keys(catalogs[locale] ?? {}).sort()).toEqual(frKeys);
    for (const value of Object.values(catalogs[locale] ?? {})) expect(String(value).trim()).not.toBe('');
  });
  it('offers French and English at launch; Portuguese and Spanish are prepared only', () => {
    expect(supportedLocales).toEqual(expect.arrayContaining(['fr', 'en']));
    expect(supportedLocales).not.toContain('pt');
    expect(languages.map((l) => l.code)).toEqual(expect.arrayContaining(['pt', 'es']));
    expect(canEnableLanguage('pt')).toBe(false);
    expect(canEnableLanguage('en')).toBe(true);
    expect(completeness('fr')).toBe(1);
  });
});

describe('resolveLocale', () => {
  it('defaults to French', () => expect(resolveLocale([])).toBe('fr'));
  it('picks English from en-CM', () => expect(resolveLocale(['en-CM'])).toBe('en'));
  it('skips unsupported tags', () => expect(resolveLocale(['de-DE', 'en'])).toBe('en'));
  it('stays within the languages enabled in the country', () => {
    expect(resolveLocale(['en-US'], ['fr'])).toBe('fr');
    expect(resolveLocale(['pt-BR'], ['fr', 'en'], 'en')).toBe('en');
  });
});

describe('createTranslator', () => {
  afterEach(() => onMissingKey(null));
  it('translates', () => {
    expect(createTranslator('fr')('common.settings')).toBe('Paramètres');
    expect(createTranslator('en')('common.settings')).toBe('Settings');
  });
  it('interpolates parameters', () => {
    expect(createTranslator('en')('sms.otp', { code: '123456', minutes: 5 })).toContain('123456');
  });
  it('falls back to the country default, never to a raw key, and reports it', () => {
    const report = vi.fn();
    onMissingKey(report);
    const t = createTranslator('pt', 'fr');
    expect(t('common.settings')).toBe('Paramètres');
    expect(report).toHaveBeenCalledWith('common.settings', 'pt');
  });
});
