# @yetari/money

Money rules from CLAUDE.md §4 / §4A, enforced in code and tests (`test/money.test.ts`).

| Rule | How |
|---|---|
| Integer `amountMinor` + ISO 4217 currency, never floats | `money()` accepts `bigint` or safe integers only; values are frozen |
| XAF: 1 minor unit = 1 XAF | `CURRENCY_DECIMALS.XAF = 0` |
| No cross-currency arithmetic | `add`, `subtract`, `compare`, `sum` throw `CurrencyMismatchError` |
| Percentages in basis points | `percentageOf(amount, bps)` = `roundHalfUp(amount × bps / 10000)`; bps must be an integer 0–10000 |
| Round once per computed line item | each `percentageOf`/`includedTax` call is one line; never round sums of unrounded parts |
| Half-up rounding | `roundHalfUp` rounds half away from zero so reversals mirror charges (`-2.5 → -3`) |
| Cash rounding | `applyCashRounding(total, step)` only for the final cash total; returns the explicit adjustment line |
| Splits without losing units | `allocate(amount, weights)` (largest remainder) |
| JSON transport | `toDTO`/`fromDTO` carry `amountMinor` as a string |

The `cashRoundingStep` value itself is a business rule: it lives in the Rules center (`money.cashRoundingStep`, scoped per country), not in code.
