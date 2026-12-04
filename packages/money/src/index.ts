/**
 * @yetari/money — CLAUDE.md §4 and §4A.
 *
 * - Amounts are integer minor units (`bigint`) + ISO 4217 currency. Never floats.
 * - XAF: 1 minor unit = 1 XAF (0 decimals). XOF likewise.
 * - Percentages are basis points (integer): 10000 bps = 100 %.
 * - Round once per computed line item with roundHalfUp, never on intermediate results.
 * - No cross-currency arithmetic: every operation on two amounts asserts equal currency.
 * - Optional cashRoundingStep applies only to the final customer total of a cash order,
 *   and the difference is returned as an explicit adjustment line.
 */

export const SUPPORTED_CURRENCIES = ['XAF', 'XOF'] as const;
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];

/** Number of decimals in the minor unit, per ISO 4217. */
export const CURRENCY_DECIMALS: Record<CurrencyCode, number> = { XAF: 0, XOF: 0 };

export interface Money {
  readonly amountMinor: bigint;
  readonly currency: CurrencyCode;
}

export class CurrencyMismatchError extends Error {
  constructor(a: CurrencyCode, b: CurrencyCode) {
    super(`Currency mismatch: ${a} vs ${b}. Cross-currency arithmetic is not allowed (§4).`);
    this.name = 'CurrencyMismatchError';
  }
}

export class InvalidMoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMoneyError';
  }
}

export function isCurrencyCode(value: string): value is CurrencyCode {
  return (SUPPORTED_CURRENCIES as readonly string[]).includes(value);
}

/**
 * Creates a Money value. Accepts bigint, or a safe integer number (e.g. from JSON);
 * rejects floats, NaN and unsafe integers.
 */
export function money(amountMinor: bigint | number, currency: CurrencyCode): Money {
  if (!isCurrencyCode(currency)) throw new InvalidMoneyError(`Unsupported currency: ${String(currency)}`);
  if (typeof amountMinor === 'number') {
    if (!Number.isSafeInteger(amountMinor)) {
      throw new InvalidMoneyError(`amountMinor must be an integer, got ${amountMinor}`);
    }
    return Object.freeze({ amountMinor: BigInt(amountMinor), currency });
  }
  if (typeof amountMinor !== 'bigint') throw new InvalidMoneyError('amountMinor must be a bigint');
  return Object.freeze({ amountMinor, currency });
}

export const zero = (currency: CurrencyCode): Money => money(0n, currency);

export function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency);
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amountMinor + b.amountMinor, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amountMinor - b.amountMinor, a.currency);
}

/** Sum of a non-empty list, or zero in `currency` when the list is empty. */
export function sum(items: readonly Money[], currency: CurrencyCode): Money {
  return items.reduce((acc, m) => add(acc, m), zero(currency));
}

export function negate(a: Money): Money {
  return money(-a.amountMinor, a.currency);
}

export function multiplyByInteger(a: Money, factor: bigint | number): Money {
  const f = typeof factor === 'number' ? toBigIntStrict(factor, 'factor') : factor;
  return money(a.amountMinor * f, a.currency);
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  return a.amountMinor === b.amountMinor ? 0 : a.amountMinor < b.amountMinor ? -1 : 1;
}

export const equals = (a: Money, b: Money): boolean => compare(a, b) === 0;
export const isZero = (a: Money): boolean => a.amountMinor === 0n;
export const isNegative = (a: Money): boolean => a.amountMinor < 0n;

/**
 * Integer division rounding half away from zero ("round half up" on magnitude),
 * so refunds/reversals mirror charges exactly: roundHalfUp(-5, 2) = -3.
 */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new RangeError('Division by zero');
  if (denominator < 0n) return roundHalfUp(-numerator, -denominator);
  const negative = numerator < 0n;
  const abs = negative ? -numerator : numerator;
  const q = (abs * 2n + denominator) / (denominator * 2n);
  return negative ? -q : q;
}

export const BPS_DENOMINATOR = 10_000n;

/** Validates a basis-point value: integer, 0..maxBps (default 100 %). */
export function assertBps(bps: number | bigint, maxBps = 10_000): bigint {
  const v = typeof bps === 'number' ? toBigIntStrict(bps, 'bps') : bps;
  if (v < 0n || v > BigInt(maxBps)) throw new RangeError(`bps out of range 0..${maxBps}: ${v}`);
  return v;
}

/**
 * One computed line item from a percentage: roundHalfUp(amount × bps / 10000).
 * Example: commission on a subtotal (§4).
 */
export function percentageOf(amount: Money, bps: number | bigint): Money {
  const b = assertBps(bps);
  return money(roundHalfUp(amount.amountMinor * b, BPS_DENOMINATOR), amount.currency);
}

/**
 * Tax contained in a tax-inclusive amount: amount − amount / (1 + rate),
 * computed as roundHalfUp(amount × bps / (10000 + bps)) in one step.
 */
export function includedTax(grossAmount: Money, rateBps: number | bigint): Money {
  const b = assertBps(rateBps);
  return money(roundHalfUp(grossAmount.amountMinor * b, BPS_DENOMINATOR + b), grossAmount.currency);
}

/**
 * Splits an amount into integer parts proportional to `weights`, with no minor unit
 * lost or created (largest-remainder method; ties go to the earlier part).
 */
export function allocate(amount: Money, weights: readonly (number | bigint)[]): Money[] {
  if (weights.length === 0) throw new RangeError('allocate needs at least one weight');
  const ws = weights.map((w, i) => {
    const v = typeof w === 'number' ? toBigIntStrict(w, `weights[${i}]`) : w;
    if (v < 0n) throw new RangeError('weights must be >= 0');
    return v;
  });
  const total = ws.reduce((a, b) => a + b, 0n);
  if (total === 0n) throw new RangeError('weights must not all be zero');
  const sign = amount.amountMinor < 0n ? -1n : 1n;
  const abs = amount.amountMinor * sign;
  const parts = ws.map((w) => (abs * w) / total);
  const remainders = ws.map((w, i) => ({ i, r: (abs * w) % total }));
  let left = abs - parts.reduce((a, b) => a + b, 0n);
  remainders.sort((x, y) => (y.r === x.r ? x.i - y.i : y.r > x.r ? 1 : -1));
  for (const { i } of remainders) {
    if (left === 0n) break;
    parts[i] = (parts[i] ?? 0n) + 1n;
    left -= 1n;
  }
  return parts.map((p) => money(p * sign, amount.currency));
}

export interface CashRoundingResult {
  /** Final total the customer pays in cash. */
  total: Money;
  /** Explicit rounding adjustment line (total − original). Zero when no rounding applied. */
  adjustment: Money;
}

/**
 * Cash rounding (§4): applied only to the final customer total of a cash order.
 * Rounds half up to the nearest multiple of `step` (e.g. 25 or 50 XAF). A step of
 * 0/undefined/1 means no rounding. The founder decides the step per country.
 */
export function applyCashRounding(total: Money, step: number | bigint | null | undefined): CashRoundingResult {
  const s = step === null || step === undefined ? 0n : typeof step === 'number' ? toBigIntStrict(step, 'step') : step;
  if (s < 0n) throw new RangeError('cashRoundingStep must be >= 0');
  if (s <= 1n) return { total, adjustment: zero(total.currency) };
  const rounded = money(roundHalfUp(total.amountMinor, s) * s, total.currency);
  return { total: rounded, adjustment: subtract(rounded, total) };
}

/** JSON-safe representation (bigint as string). */
export interface MoneyDTO {
  amountMinor: string;
  currency: CurrencyCode;
}

export function toDTO(m: Money): MoneyDTO {
  return { amountMinor: m.amountMinor.toString(), currency: m.currency };
}

export function fromDTO(dto: { amountMinor: string | number; currency: string }): Money {
  if (!isCurrencyCode(dto.currency)) throw new InvalidMoneyError(`Unsupported currency: ${dto.currency}`);
  if (typeof dto.amountMinor === 'number') return money(dto.amountMinor, dto.currency);
  if (!/^-?\d+$/.test(dto.amountMinor)) throw new InvalidMoneyError(`Invalid amountMinor: ${dto.amountMinor}`);
  return money(BigInt(dto.amountMinor), dto.currency);
}

/** Display only (never for arithmetic). e.g. format(money(12500n,'XAF'),'fr') → "12 500 FCFA". */
export function format(m: Money, locale: 'fr' | 'en' = 'fr'): string {
  const decimals = CURRENCY_DECIMALS[m.currency];
  const negative = m.amountMinor < 0n;
  const abs = negative ? -m.amountMinor : m.amountMinor;
  const intPart = decimals === 0 ? abs : abs / 10n ** BigInt(decimals);
  const sep = locale === 'fr' ? ' ' : ',';
  const grouped = intPart.toString().replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  const symbol = m.currency === 'XAF' || m.currency === 'XOF' ? 'FCFA' : m.currency;
  return `${negative ? '-' : ''}${grouped} ${symbol}`;
}

function toBigIntStrict(n: number, name: string): bigint {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${name} must be an integer, got ${n}`);
  return BigInt(n);
}
