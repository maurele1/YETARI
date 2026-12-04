import { applyCashRounding, includedTax, money, percentageOf, roundHalfUp, sum, zero, type CurrencyCode, type Money } from '@yetari/money';
import { badRequest } from '../common/errors';
import type { DistanceBand } from './price-values';
import type { PriceValue, PricingMode } from './registry';

/**
 * Pure fee calculator (§16.1, §16.7, §16.8, §16.16, §16.24, §16.44). Every
 * amount comes from the Pricing center values passed in; nothing is hard-coded.
 * Rounding happens once per computed line (§4), never on intermediate results.
 */

export type LineKind =
  | 'ITEMS'
  | 'DELIVERY_FEE'
  | 'SIZE_SUPPLEMENT'
  | 'SMALL_ORDER_FEE'
  | 'SERVICE_FEE'
  | 'SURCHARGE_RAIN'
  | 'SURCHARGE_NIGHT'
  | 'SURCHARGE_PEAK'
  | 'SURCHARGE_CAP'
  | 'PICKUP_FEE'
  | 'SCHEDULING_FEE'
  | 'INSURANCE'
  | 'TIP'
  | 'TAX'
  | 'CASH_ROUNDING';

export interface FeeLine {
  kind: LineKind;
  amount: Money;
  /** Informational (tax included in prices): shown, not added to the total. */
  included: boolean;
  details?: Record<string, unknown>;
}

export interface TaxConfig {
  code: string;
  rateBps: number;
  appliesTo: readonly string[];
  pricesIncludeTax: boolean;
  confirmed: boolean;
}

/** Resolved price values by price type key (null = not applied, e.g. a surcharge that is off). */
export type PriceValues = Partial<Record<string, PriceValue | null>>;

export interface FeeInput {
  currency: CurrencyCode;
  service: string;
  fulfilmentMethod: 'DELIVERY' | 'PICKUP' | 'DINE_IN';
  isParcel: boolean;
  subtotalMinor: bigint;
  distanceMeters: number | null;
  largestSize: 'SMALL' | 'MEDIUM' | 'LARGE' | 'BULKY' | null;
  scheduled: boolean;
  tipMinor: bigint;
  parcel: { declaredValueMinor: bigint; insured: boolean } | null;
  paymentMethod: string;
  cashRoundingStep: number | null;
  /** Neighbourhood matrix price for the trip, when one is defined (§16.16). */
  neighbourhoodPriceMinor: bigint | null;
  prices: PriceValues;
  taxes: readonly TaxConfig[];
}

export interface FeeResult {
  lines: FeeLine[];
  subtotal: Money;
  total: Money;
  deliveryFee: { mode: PricingMode; via: 'DISTANCE' | 'MATRIX' } | null;
  /** Not shown to the customer: what partners earn and the platform commission (§16.38). */
  partner: { riderPay: Money | null; merchantCommission: Money | null };
}

/** Which lines each tax `appliesTo` category covers (§16.1). Tips are never taxed. */
const TAX_BASE: Record<string, readonly LineKind[]> = {
  ITEMS: ['ITEMS'],
  DELIVERY_FEE: ['DELIVERY_FEE', 'SIZE_SUPPLEMENT', 'SURCHARGE_RAIN', 'SURCHARGE_NIGHT', 'SURCHARGE_PEAK', 'SURCHARGE_CAP'],
  SERVICE_FEE: ['SERVICE_FEE', 'SMALL_ORDER_FEE', 'PICKUP_FEE', 'SCHEDULING_FEE', 'INSURANCE'],
};

const METERS_PER_KM = 1000n; // not-a-rule: unit conversion

const minorOf = (v: unknown): bigint => BigInt(v as string);
const optMinor = (v: unknown): bigint | null => (v === null || v === undefined ? null : BigInt(v as string));

/** amount × bps / 10000, rounded half up once; negative bps allowed (discounts). */
function bpsOf(amountMinor: bigint, bps: number): bigint {
  return roundHalfUp(amountMinor * BigInt(bps), 10_000n); // not-a-rule: basis points denominator
}

function clamp(v: bigint, min: bigint | null, max: bigint | null): bigint {
  let r = v;
  if (min !== null && r < min) r = min;
  if (max !== null && r > max) r = max;
  return r;
}

/** Distance fee: band amount when the distance falls in a band, else base + per km, then minimum/maximum. */
export function distanceFee(value: PriceValue, distanceMeters: number): { amountMinor: bigint; band: number | null } {
  const bands = (value.bands as DistanceBand[] | null) ?? null;
  const meters = BigInt(Math.max(0, Math.round(distanceMeters)));
  if (bands) {
    const i = bands.findIndex((b) => meters <= BigInt(b.upToMeters));
    if (i >= 0) return { amountMinor: clamp(BigInt((bands[i] as DistanceBand).amountMinor), minorOf(value.minimumMinor), optMinor(value.maximumMinor)), band: i };
  }
  const linear = minorOf(value.baseMinor) + roundHalfUp(minorOf(value.perKmMinor) * meters, METERS_PER_KM);
  return { amountMinor: clamp(linear, minorOf(value.minimumMinor), optMinor(value.maximumMinor)), band: null };
}

/** Rider pay for one delivery (§16.38): base + per km (+ waiting beyond free minutes), at least the guaranteed minimum. */
export function riderPay(value: PriceValue, distanceMeters: number, waitingMinutes = 0): bigint {
  const meters = BigInt(Math.max(0, Math.round(distanceMeters)));
  const billableWait = BigInt(Math.max(0, Math.ceil(waitingMinutes) - (value.freeWaitingMinutes as number)));
  const pay = minorOf(value.baseMinor) + roundHalfUp(minorOf(value.perKmMinor) * meters, METERS_PER_KM) + billableWait * minorOf(value.waitingPerMinuteMinor);
  return clamp(pay, minorOf(value.minimumMinor), null);
}

export function computeFees(input: FeeInput): FeeResult {
  const cur = input.currency;
  const m = (v: bigint) => money(v, cur);
  const lines: FeeLine[] = [];
  const push = (kind: LineKind, amountMinor: bigint, details?: Record<string, unknown>) => {
    if (amountMinor !== 0n || kind === 'DELIVERY_FEE' || kind === 'ITEMS') lines.push({ kind, amount: m(amountMinor), included: false, ...(details ? { details } : {}) });
  };
  const p = input.prices;
  const delivery = input.fulfilmentMethod === 'DELIVERY';

  if (!input.isParcel) push('ITEMS', input.subtotalMinor);

  // Delivery fee (§16.8, §16.16)
  let deliveryFeeMinor = 0n;
  let deliveryFee: FeeResult['deliveryFee'] = null;
  if (delivery) {
    const mode = ((p['delivery.mode']?.mode as PricingMode | undefined) ?? 'DISTANCE') as PricingMode;
    if (mode !== 'DISTANCE' && input.neighbourhoodPriceMinor !== null) {
      deliveryFeeMinor = input.neighbourhoodPriceMinor;
      deliveryFee = { mode, via: 'MATRIX' };
    } else if (mode === 'ZONE_TO_ZONE') {
      throw badRequest('NO_NEIGHBOURHOOD_PRICE');
    } else {
      if (input.distanceMeters === null) throw badRequest('ROUTE_UNAVAILABLE');
      const d = distanceFee(p['delivery.distanceFee'] as PriceValue, input.distanceMeters);
      deliveryFeeMinor = d.amountMinor;
      deliveryFee = { mode, via: 'DISTANCE' };
    }
    push('DELIVERY_FEE', deliveryFeeMinor, { mode, via: deliveryFee.via, distanceMeters: input.distanceMeters });

    const sizes = p['delivery.sizeSupplement'];
    if (sizes && input.largestSize && input.largestSize !== 'SMALL') push('SIZE_SUPPLEMENT', minorOf(sizes[input.largestSize]), { sizeClass: input.largestSize });

    const small = p['delivery.smallOrder'];
    if (small && !input.isParcel && input.subtotalMinor < minorOf(small.thresholdMinor)) {
      push('SMALL_ORDER_FEE', minorOf(small.feeMinor), { thresholdMinor: String(small.thresholdMinor) });
    }

    // Surcharges with a cap on their total (§16.8)
    const surchargeLines: Array<[LineKind, bigint]> = [];
    for (const [key, kind] of [['surcharge.rain', 'SURCHARGE_RAIN'], ['surcharge.night', 'SURCHARGE_NIGHT'], ['surcharge.peak', 'SURCHARGE_PEAK']] as const) {
      const v = p[key];
      if (!v) continue;
      const amount = minorOf(v.fixedMinor) + bpsOf(deliveryFeeMinor, v.percentBps as number);
      if (amount > 0n) surchargeLines.push([kind, amount]);
    }
    for (const [kind, amount] of surchargeLines) push(kind, amount);
    const cap = p['surcharge.cap'];
    const totalSurcharges = surchargeLines.reduce((a, [, v]) => a + v, 0n);
    if (cap && totalSurcharges > 0n) {
      const capMinor = [minorOf(cap.maxTotalMinor), bpsOf(deliveryFeeMinor, cap.maxPercentBps as number)].reduce((a, b) => (a < b ? a : b));
      if (totalSurcharges > capMinor) push('SURCHARGE_CAP', capMinor - totalSurcharges, { capMinor: capMinor.toString() });
    }
  }

  // Service fee on the basket (or the delivery fee for parcels)
  const service = p['delivery.serviceFee'];
  if (service) {
    const base = input.isParcel ? deliveryFeeMinor : input.subtotalMinor;
    const fee = clamp(minorOf(service.fixedMinor) + bpsOf(base, service.percentBps as number), minorOf(service.minimumMinor), optMinor(service.maximumMinor));
    push('SERVICE_FEE', fee);
  }

  if (input.fulfilmentMethod === 'PICKUP') {
    const v = p['pickup.fee'];
    if (v) push('PICKUP_FEE', minorOf(v.fixedMinor) + bpsOf(input.subtotalMinor, v.percentBps as number));
  }
  if (input.scheduled) {
    const v = p['scheduling.fee'];
    if (v) push('SCHEDULING_FEE', minorOf(v.fixedMinor) + bpsOf(input.subtotalMinor, v.percentBps as number));
  }
  if (input.parcel?.insured) {
    const v = p['parcel.insurance'] as PriceValue;
    push('INSURANCE', clamp(bpsOf(input.parcel.declaredValueMinor, v.percentBps as number), minorOf(v.minimumMinor), null), { declaredValueMinor: input.parcel.declaredValueMinor.toString() });
  }

  // Taxes (§16.1): one line per tax; included taxes are informational.
  for (const tax of input.taxes) {
    const kinds = new Set(tax.appliesTo.flatMap((a) => TAX_BASE[a] ?? []));
    const base = lines.filter((l) => !l.included && kinds.has(l.kind)).reduce((a, l) => a + l.amount.amountMinor, 0n);
    if (base <= 0n) continue;
    const amount = tax.pricesIncludeTax ? includedTax(m(base), tax.rateBps) : percentageOf(m(base), tax.rateBps);
    lines.push({ kind: 'TAX', amount, included: tax.pricesIncludeTax, details: { code: tax.code, rateBps: tax.rateBps, confirmed: tax.confirmed } });
  }

  if (input.tipMinor > 0n) push('TIP', input.tipMinor);

  let total = sum(lines.filter((l) => !l.included).map((l) => l.amount), cur);
  if (input.paymentMethod === 'CASH' && input.cashRoundingStep) {
    const r = applyCashRounding(total, input.cashRoundingStep);
    if (r.adjustment.amountMinor !== 0n) lines.push({ kind: 'CASH_ROUNDING', amount: r.adjustment, included: false, details: { step: input.cashRoundingStep } });
    total = r.total;
  }
  if (total.amountMinor < 0n) total = zero(cur);

  const rider = delivery && p['riderPay.delivery'] && input.distanceMeters !== null ? m(riderPay(p['riderPay.delivery'], input.distanceMeters)) : null;
  const commission = !input.isParcel && p['commission.merchant'] ? m(bpsOf(input.subtotalMinor, p['commission.merchant'].percentBps as number) + minorOf(p['commission.merchant'].fixedMinor)) : null;

  return { lines, subtotal: m(input.subtotalMinor), total, deliveryFee, partner: { riderPay: rider, merchantCommission: commission } };
}

