import { describe, expect, it } from 'vitest';
import { allowedPairs, colors, contrastRatio, forbiddenPairs, AA_TEXT } from '../src/tokens';

describe('contrastRatio', () => {
  it('computes black on white as 21:1', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
  });
  it('is symmetric', () => {
    expect(contrastRatio(colors.brand.navy, colors.brand.gold)).toBeCloseTo(
      contrastRatio(colors.brand.gold, colors.brand.navy),
      10,
    );
  });
  it('rejects malformed colours', () => {
    expect(() => contrastRatio('navy', '#FFFFFF')).toThrow();
  });
});

describe('§2B.1 documented ratios', () => {
  // Values from the spec, rounded to one decimal.
  const documented: Array<[string, string, string, number]> = [
    ['navy on gold', colors.brand.navy, colors.brand.gold, 7.9],
    ['white on navy', colors.surface.card, colors.brand.navy, 14.6],
    ['primary text on white', colors.text.primary, colors.surface.card, 14.4],
    ['secondary on white', colors.text.secondary, colors.surface.card, 6.1],
    ['secondary on background', colors.text.secondary, colors.surface.background, 5.7],
    ['white on green', colors.surface.card, colors.status.success, 6.4],
    ['white on red', colors.surface.card, colors.status.error, 6.6],
    ['gold on white', colors.brand.gold, colors.surface.card, 1.8],
  ];
  it.each(documented)('%s ≈ %s', (_name, fg, bg, expected) => {
    expect(Math.abs(contrastRatio(fg, bg) - expected)).toBeLessThanOrEqual(0.15);
  });
});

describe('token pairs', () => {
  it.each(allowedPairs.map((p) => [p.name, p] as const))('%s meets AA', (_n, p) => {
    expect(contrastRatio(p.fg, p.bg)).toBeGreaterThanOrEqual(p.min);
  });
  it.each(forbiddenPairs.map((p) => [p.name, p] as const))('%s stays forbidden', (_n, p) => {
    expect(contrastRatio(p.fg, p.bg)).toBeLessThan(AA_TEXT);
  });
});
