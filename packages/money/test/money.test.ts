import { describe, expect, it } from 'vitest';
import {
  CurrencyMismatchError,
  InvalidMoneyError,
  add,
  allocate,
  applyCashRounding,
  compare,
  format,
  fromDTO,
  includedTax,
  money,
  multiplyByInteger,
  negate,
  percentageOf,
  roundHalfUp,
  subtract,
  sum,
  toDTO,
} from '../src';

const xaf = (n: number) => money(n, 'XAF');

describe('money()', () => {
  it('accepts bigint and safe integers', () => {
    expect(money(12500n, 'XAF').amountMinor).toBe(12500n);
    expect(xaf(12500).amountMinor).toBe(12500n);
  });
  it('rejects floats, NaN and unsafe integers (§4: never floats)', () => {
    expect(() => xaf(10.5)).toThrow(InvalidMoneyError);
    expect(() => xaf(Number.NaN)).toThrow(InvalidMoneyError);
    expect(() => xaf(2 ** 60)).toThrow(InvalidMoneyError);
  });
  it('rejects unsupported currencies', () => {
    expect(() => money(1n, 'EUR' as never)).toThrow(InvalidMoneyError);
  });
  it('is immutable', () => {
    expect(Object.isFrozen(xaf(1))).toBe(true);
  });
});

describe('no cross-currency arithmetic (§4)', () => {
  const a = money(100n, 'XAF');
  const b = money(100n, 'XOF');
  it.each([
    ['add', () => add(a, b)],
    ['subtract', () => subtract(a, b)],
    ['compare', () => compare(a, b)],
    ['sum', () => sum([a, b], 'XAF')],
  ])('%s throws CurrencyMismatchError', (_name, fn) => {
    expect(fn).toThrow(CurrencyMismatchError);
  });
});

describe('arithmetic', () => {
  it('adds, subtracts, negates, multiplies', () => {
    expect(add(xaf(1000), xaf(250)).amountMinor).toBe(1250n);
    expect(subtract(xaf(1000), xaf(1250)).amountMinor).toBe(-250n);
    expect(negate(xaf(5)).amountMinor).toBe(-5n);
    expect(multiplyByInteger(xaf(1500), 3).amountMinor).toBe(4500n);
    expect(() => multiplyByInteger(xaf(1), 1.5)).toThrow(RangeError);
  });
  it('sums an empty list to zero in the given currency', () => {
    expect(sum([], 'XAF')).toEqual(xaf(0));
  });
  it('handles amounts beyond Number.MAX_SAFE_INTEGER without precision loss', () => {
    const big = money(9_007_199_254_740_993n, 'XAF');
    expect(add(big, xaf(1)).amountMinor).toBe(9_007_199_254_740_994n);
  });
});

describe('roundHalfUp', () => {
  it.each([
    [5n, 2n, 3n], // 2.5 → 3
    [4n, 2n, 2n],
    [7n, 3n, 2n], // 2.33 → 2
    [8n, 3n, 3n], // 2.67 → 3
    [-5n, 2n, -3n], // symmetric for reversals
    [-7n, 3n, -2n],
    [5n, -2n, -3n],
    [0n, 7n, 0n],
  ])('roundHalfUp(%s, %s) = %s', (n, d, expected) => {
    expect(roundHalfUp(n, d)).toBe(expected);
  });
  it('rejects division by zero', () => {
    expect(() => roundHalfUp(1n, 0n)).toThrow(RangeError);
  });
});

describe('percentageOf (basis points, §4)', () => {
  it('commission = roundHalfUp(subtotal × bps / 10000)', () => {
    // 15 % of 3 333 XAF = 499.95 → 500
    expect(percentageOf(xaf(3333), 1500).amountMinor).toBe(500n);
    // 12.5 % of 1 004 = 125.5 → 126 (half up)
    expect(percentageOf(xaf(1004), 1250).amountMinor).toBe(126n);
    // 19.25 % VAT on 10 000 = 1 925
    expect(percentageOf(xaf(10000), 1925).amountMinor).toBe(1925n);
  });
  it('rejects non-integer or out-of-range bps', () => {
    expect(() => percentageOf(xaf(100), 12.5)).toThrow(RangeError);
    expect(() => percentageOf(xaf(100), -1)).toThrow(RangeError);
    expect(() => percentageOf(xaf(100), 10001)).toThrow(RangeError);
  });
  it('rounds once per line, not on intermediate results', () => {
    // Two lines of 333 at 15 %: each line 49.95 → 50, total 100.
    // Rounding the sum instead (666 × 15 % = 99.9 → 100) happens to match here,
    // but per-line rounding is the documented rule and what the pricing service does.
    const lines = [xaf(333), xaf(333)].map((l) => percentageOf(l, 1500));
    expect(sum(lines, 'XAF').amountMinor).toBe(100n);
  });
});

describe('includedTax', () => {
  it('extracts VAT contained in a tax-inclusive price', () => {
    // 11 925 incl. 19.25 % → tax 1 925
    expect(includedTax(xaf(11925), 1925).amountMinor).toBe(1925n);
  });
});

describe('allocate', () => {
  it('never loses or creates a minor unit', () => {
    const parts = allocate(xaf(100), [1, 1, 1]);
    expect(parts.map((p) => p.amountMinor)).toEqual([34n, 33n, 33n]);
    expect(sum(parts, 'XAF').amountMinor).toBe(100n);
  });
  it('splits negative amounts symmetrically', () => {
    expect(allocate(xaf(-100), [1, 1, 1]).map((p) => p.amountMinor)).toEqual([-34n, -33n, -33n]);
  });
  it('respects weights', () => {
    expect(allocate(xaf(1000), [7000, 3000]).map((p) => p.amountMinor)).toEqual([700n, 300n]);
  });
  it('rejects empty or all-zero weights', () => {
    expect(() => allocate(xaf(1), [])).toThrow(RangeError);
    expect(() => allocate(xaf(1), [0, 0])).toThrow(RangeError);
  });
});

describe('applyCashRounding (§4)', () => {
  it('rounds the final total to the step and returns an explicit adjustment line', () => {
    const r = applyCashRounding(xaf(12_510), 25);
    expect(r.total.amountMinor).toBe(12_500n);
    expect(r.adjustment.amountMinor).toBe(-10n);
  });
  it('rounds half up', () => {
    expect(applyCashRounding(xaf(12_525), 50).total.amountMinor).toBe(12_550n);
    expect(applyCashRounding(xaf(12_524), 50).total.amountMinor).toBe(12_500n);
  });
  it('is a no-op when no step is configured', () => {
    for (const step of [undefined, null, 0, 1]) {
      const r = applyCashRounding(xaf(12_510), step);
      expect(r.total.amountMinor).toBe(12_510n);
      expect(r.adjustment.amountMinor).toBe(0n);
    }
  });
  it('total = original + adjustment', () => {
    const original = xaf(9_999);
    const r = applyCashRounding(original, 25);
    expect(add(original, r.adjustment)).toEqual(r.total);
  });
});

describe('DTO and formatting', () => {
  it('round-trips through JSON-safe DTOs', () => {
    const m = money(123456789012345678n, 'XAF');
    expect(fromDTO(JSON.parse(JSON.stringify(toDTO(m))))).toEqual(m);
  });
  it('rejects malformed DTOs', () => {
    expect(() => fromDTO({ amountMinor: '12.5', currency: 'XAF' })).toThrow(InvalidMoneyError);
    expect(() => fromDTO({ amountMinor: '1', currency: 'USD' })).toThrow(InvalidMoneyError);
  });
  it('formats for display', () => {
    expect(format(xaf(12500), 'fr')).toBe('12 500 FCFA');
    expect(format(xaf(-1250000), 'en')).toBe('-1,250,000 FCFA');
  });
});
