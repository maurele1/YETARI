import { describe, expect, it } from 'vitest';
import { computeFees, distanceFee, riderPay, type FeeInput } from '../../src/pricing/calculator';
import { PRICE_TYPES } from '../../src/pricing/registry';

const defaults = Object.fromEntries(PRICE_TYPES.map((p) => [p.key, p.default]));

const base = (over: Partial<FeeInput> = {}): FeeInput => ({
  currency: 'XAF',
  service: 'FOOD',
  fulfilmentMethod: 'DELIVERY',
  isParcel: false,
  subtotalMinor: 5000n,
  distanceMeters: 3000,
  largestSize: 'SMALL',
  scheduled: false,
  tipMinor: 0n,
  parcel: null,
  paymentMethod: 'MTN_MOMO',
  cashRoundingStep: null,
  neighbourhoodPriceMinor: null,
  prices: { ...defaults },
  taxes: [],
  ...over,
});

const line = (r: ReturnType<typeof computeFees>, kind: string) => r.lines.find((l) => l.kind === kind)?.amount.amountMinor;

describe('fee calculator (§16.8, §16.16)', () => {
  it('distance fee = base + per km rounded once, then minimum/maximum', () => {
    const v = { baseMinor: '500', perKmMinor: '150', minimumMinor: '600', maximumMinor: '1000', bands: null };
    expect(distanceFee(v, 3333).amountMinor).toBe(1000n); // 500 + 499.95 → 1000 (rounded once), max 1000
    expect(distanceFee(v, 0).amountMinor).toBe(600n); // minimum
    expect(distanceFee({ ...v, maximumMinor: null }, 10_000).amountMinor).toBe(2000n);
  });

  it('uses distance bands when the distance falls in one, else base + per km', () => {
    const v = { baseMinor: '500', perKmMinor: '100', minimumMinor: '0', maximumMinor: null, bands: [{ upToMeters: 2000, amountMinor: '700' }, { upToMeters: 5000, amountMinor: '1200' }] };
    expect(distanceFee(v, 1500)).toEqual({ amountMinor: 700n, band: 0 });
    expect(distanceFee(v, 5000)).toEqual({ amountMinor: 1200n, band: 1 });
    expect(distanceFee(v, 8000)).toEqual({ amountMinor: 1300n, band: null });
  });

  it('itemises delivery, small-order fee and total for a basket under the threshold', () => {
    const r = computeFees(base({ subtotalMinor: 1500n }));
    expect(line(r, 'ITEMS')).toBe(1500n);
    expect(line(r, 'DELIVERY_FEE')).toBe(950n); // 500 + 3 km × 150
    expect(line(r, 'SMALL_ORDER_FEE')).toBe(300n);
    expect(r.total.amountMinor).toBe(2750n);
    expect(r.deliveryFee).toEqual({ mode: 'DISTANCE', via: 'DISTANCE' });
  });

  it('ZONE_TO_ZONE uses the neighbourhood price and refuses a trip without one; HYBRID falls back to distance', () => {
    const z2z = { ...defaults, 'delivery.mode': { mode: 'ZONE_TO_ZONE' } };
    expect(line(computeFees(base({ prices: z2z, neighbourhoodPriceMinor: 800n })), 'DELIVERY_FEE')).toBe(800n);
    expect(() => computeFees(base({ prices: z2z }))).toThrow();
    const hybrid = { ...defaults, 'delivery.mode': { mode: 'HYBRID' } };
    expect(computeFees(base({ prices: hybrid })).deliveryFee).toEqual({ mode: 'HYBRID', via: 'DISTANCE' });
    expect(computeFees(base({ prices: hybrid, neighbourhoodPriceMinor: 650n })).deliveryFee).toEqual({ mode: 'HYBRID', via: 'MATRIX' });
  });

  it('caps the total of surcharges with a negative cap line', () => {
    const prices = { ...defaults, 'surcharge.rain': { fixedMinor: '500', percentBps: 0 }, 'surcharge.night': { fixedMinor: '700', percentBps: 0 }, 'surcharge.cap': { maxTotalMinor: '1000', maxPercentBps: 10_000 } };
    const r = computeFees(base({ prices }));
    expect(line(r, 'SURCHARGE_RAIN')).toBe(500n);
    expect(line(r, 'SURCHARGE_NIGHT')).toBe(700n);
    expect(line(r, 'SURCHARGE_CAP')).toBe(-250n); // cap = min(1000, 100 % of the 950 delivery fee)
  });

  it('pickup has no delivery lines and may carry a negative (discount) fee; tips are separate and never taxed', () => {
    const prices = { ...defaults, 'pickup.fee': { fixedMinor: '-200', percentBps: 0 } };
    const r = computeFees(base({ fulfilmentMethod: 'PICKUP', prices, distanceMeters: null }));
    expect(line(r, 'DELIVERY_FEE')).toBeUndefined();
    expect(line(r, 'PICKUP_FEE')).toBe(-200n);
    expect(r.total.amountMinor).toBe(4800n);
    const tipped = computeFees(base({ tipMinor: 500n, taxes: [{ code: 'VAT', rateBps: 1000, appliesTo: ['ITEMS', 'DELIVERY_FEE'], pricesIncludeTax: false, confirmed: true }] }));
    expect(line(tipped, 'TIP')).toBe(500n);
    expect(tipped.lines.find((l) => l.kind === 'TAX')?.amount.amountMinor).toBe(595n); // 10 % of 5000 + 950
  });

  it('included tax is informational and not added to the total (§16.1)', () => {
    const r = computeFees(base({ taxes: [{ code: 'VAT', rateBps: 1925, appliesTo: ['ITEMS'], pricesIncludeTax: true, confirmed: false }] }));
    const tax = r.lines.find((l) => l.kind === 'TAX');
    expect(tax?.included).toBe(true);
    expect(tax?.amount.amountMinor).toBe(807n); // 5000 × 1925 / 11925
    expect(r.total.amountMinor).toBe(5950n);
  });

  it('cash rounding is an explicit line on cash orders only (§4)', () => {
    const r = computeFees(base({ fulfilmentMethod: 'PICKUP', distanceMeters: null, subtotalMinor: 5010n, paymentMethod: 'CASH', cashRoundingStep: 25 }));
    expect(line(r, 'CASH_ROUNDING')).toBe(-10n); // 5010 → nearest 25 = 5000
    expect(r.total.amountMinor).toBe(5000n);
  });

  it('parcels: no items line, insurance from the declared value, size supplement', () => {
    const r = computeFees(base({ isParcel: true, service: 'PARCEL', subtotalMinor: 0n, largestSize: 'LARGE', parcel: { declaredValueMinor: 50_000n, insured: true } }));
    expect(line(r, 'ITEMS')).toBeUndefined();
    expect(line(r, 'INSURANCE')).toBe(1000n); // 2 % of 50 000
    expect(line(r, 'SIZE_SUPPLEMENT')).toBe(500n);
    expect(line(r, 'SMALL_ORDER_FEE')).toBeUndefined();
  });

  it('computes rider pay and merchant commission from the Pricing center', () => {
    const r = computeFees(base());
    expect(r.partner.riderPay?.amountMinor).toBe(700n); // 400 + 3 × 100
    expect(r.partner.merchantCommission?.amountMinor).toBe(750n); // 15 % of 5000
    expect(riderPay({ baseMinor: '400', perKmMinor: '100', minimumMinor: '500', waitingPerMinuteMinor: '25', freeWaitingMinutes: 5 }, 500, 9)).toBe(550n);
  });
});
