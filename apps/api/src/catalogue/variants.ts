/**
 * Pure rules for variants (§16.15): canonical option keys, the price in force,
 * the honest "was X, now Y" display and availability. Kept free of I/O so they
 * are unit-tested directly.
 */

export const MAX_OPTION_TYPES = 3; // not-a-rule: §16.15 "up to 3 option types"
export const MAX_PHOTOS = 8; // not-a-rule: §16.15 "up to 8 photos"

export interface OptionType {
  key: string;
  nameFr: string;
  nameEn: string;
}

/** "colour=Rouge|size=M": keys sorted, values trimmed; "" for a default variant. */
export function optionsKey(options: Record<string, string>): string {
  return Object.keys(options)
    .sort()
    .map((k) => `${k}=${String(options[k]).trim()}`)
    .join('|');
}

/** Checks a variant's options against the product's option types: every type, nothing else, no empty value. */
export function optionsMatch(types: readonly OptionType[], options: Record<string, string>): boolean {
  const keys = Object.keys(options);
  if (keys.length !== types.length) return false;
  return types.every((t) => (options[t.key] ?? '').trim().length > 0);
}

export interface PriceFields {
  priceMinor: bigint;
  salePriceMinor: bigint | null;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
}

export function saleActive(v: PriceFields, at: Date): boolean {
  return v.salePriceMinor !== null && v.saleStartsAt !== null && v.saleStartsAt <= at && (v.saleEndsAt === null || v.saleEndsAt > at);
}

/** The unit price customers pay at `at`. */
export function effectivePrice(v: PriceFields, at: Date): bigint {
  return saleActive(v, at) ? (v.salePriceMinor as bigint) : v.priceMinor;
}

export interface PriceHistoryRow {
  priceMinor: bigint;
  createdAt: Date;
}

/**
 * "Was X" is shown only if X was genuinely the price for at least `minDays`
 * before the sale started (§16.15): the regular price must have been set at
 * least that long before, and not changed in between.
 */
export function wasPriceGenuine(v: PriceFields, history: readonly PriceHistoryRow[], minDays: number): boolean {
  if (v.saleStartsAt === null) return false;
  const DAY_MS = 86_400_000; // not-a-rule: unit conversion
  const before = [...history].filter((h) => h.createdAt <= v.saleStartsAt!).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  // The latest price set before the sale started must equal the current regular price…
  let since: Date | null = null;
  for (const h of before) {
    if (h.priceMinor !== v.priceMinor) break;
    since = h.createdAt; // …and we walk back while it stayed the same.
  }
  if (since === null) return false;
  return v.saleStartsAt.getTime() - since.getTime() >= minDays * DAY_MS;
}

export interface StockFields {
  trackInventory: boolean;
  inStock: boolean;
  stockQuantity: number;
  archivedAt: Date | null;
}

/** Whether `quantity` units can be ordered right now. */
export function canOrder(v: StockFields, quantity: number): boolean {
  if (v.archivedAt !== null) return false;
  return v.trackInventory ? v.stockQuantity >= quantity : v.inStock;
}

export function isAvailable(v: StockFields): boolean {
  return canOrder(v, 1);
}
