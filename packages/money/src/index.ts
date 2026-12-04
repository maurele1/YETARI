/**
 * @yetari/money — foundation only. Arithmetic, roundHalfUp, basis points,
 * currency-equality assertions and cashRoundingStep land in step 1.2 (§4).
 */

/** ISO 4217 currency codes supported so far (XAF pilot; XOF kept separate, never netted). */
export type CurrencyCode = 'XAF' | 'XOF';

/** Integer minor units + currency. Never a float (§4). */
export interface Money {
  amountMinor: bigint;
  currency: CurrencyCode;
}
