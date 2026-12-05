import { describe, expect, it } from 'vitest';
import { canOrder, effectivePrice, isAvailable, optionsKey, optionsMatch, saleActive, wasPriceGenuine } from '../../src/catalogue/variants';

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const types = [
  { key: 'size', nameFr: 'Taille', nameEn: 'Size' },
  { key: 'colour', nameFr: 'Couleur', nameEn: 'Colour' },
];

describe('variant options (§16.15)', () => {
  it('builds the same key whatever the order, trimming values', () => {
    expect(optionsKey({ size: ' M ', colour: 'Rouge' })).toBe('colour=Rouge|size=M');
    expect(optionsKey({ colour: 'Rouge', size: 'M' })).toBe(optionsKey({ size: 'M', colour: 'Rouge' }));
    expect(optionsKey({})).toBe('');
  });

  it('requires every option type, nothing else and no empty value', () => {
    expect(optionsMatch(types, { size: 'M', colour: 'Rouge' })).toBe(true);
    expect(optionsMatch(types, { size: 'M' })).toBe(false);
    expect(optionsMatch(types, { size: 'M', colour: ' ' })).toBe(false);
    expect(optionsMatch(types, { size: 'M', colour: 'Rouge', material: 'Coton' })).toBe(false);
    expect(optionsMatch([], {})).toBe(true);
  });
});

describe('sale prices (§16.15)', () => {
  const v = { priceMinor: 10_000n, salePriceMinor: 8_000n, saleStartsAt: day(10), saleEndsAt: day(20) };

  it('applies the sale price only between its dates', () => {
    expect(effectivePrice(v, day(9))).toBe(10_000n);
    expect(effectivePrice(v, day(10))).toBe(8_000n);
    expect(effectivePrice(v, day(19))).toBe(8_000n);
    expect(effectivePrice(v, day(20))).toBe(10_000n);
    expect(saleActive({ ...v, saleEndsAt: null }, day(400))).toBe(true);
    expect(saleActive({ ...v, salePriceMinor: null }, day(15))).toBe(false);
  });

  it('shows "was X" only when X was the real price long enough before the sale', () => {
    expect(wasPriceGenuine(v, [{ priceMinor: 10_000n, createdAt: day(0) }], 7)).toBe(true);
    // Set only 3 days before the sale: not genuine.
    expect(wasPriceGenuine(v, [{ priceMinor: 10_000n, createdAt: day(7) }], 7)).toBe(false);
    // Raised just before the sale to inflate the discount: not genuine.
    expect(wasPriceGenuine(v, [{ priceMinor: 8_000n, createdAt: day(0) }, { priceMinor: 10_000n, createdAt: day(8) }], 7)).toBe(false);
    // Same price re-saved: still counts from the first time.
    expect(wasPriceGenuine(v, [{ priceMinor: 10_000n, createdAt: day(1) }, { priceMinor: 10_000n, createdAt: day(9) }], 7)).toBe(true);
    // Changes after the sale started are ignored.
    expect(wasPriceGenuine(v, [{ priceMinor: 10_000n, createdAt: day(0) }, { priceMinor: 12_000n, createdAt: day(12) }], 7)).toBe(true);
    expect(wasPriceGenuine({ ...v, saleStartsAt: null }, [{ priceMinor: 10_000n, createdAt: day(0) }], 7)).toBe(false);
    expect(wasPriceGenuine(v, [], 7)).toBe(false);
  });
});

describe('availability (§16.15)', () => {
  const tracked = { trackInventory: true, inStock: true, stockQuantity: 2, archivedAt: null };
  const untracked = { trackInventory: false, inStock: true, stockQuantity: 0, archivedAt: null };

  it('uses the counted quantity when stock is tracked', () => {
    expect(canOrder(tracked, 2)).toBe(true);
    expect(canOrder(tracked, 3)).toBe(false);
    expect(isAvailable({ ...tracked, stockQuantity: 0 })).toBe(false);
  });

  it('uses the in-stock switch when it is not', () => {
    expect(canOrder(untracked, 50)).toBe(true);
    expect(isAvailable({ ...untracked, inStock: false })).toBe(false);
  });

  it('never sells an archived variant', () => {
    expect(isAvailable({ ...tracked, archivedAt: day(0) })).toBe(false);
  });
});
