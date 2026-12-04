import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderStateMachinesDoc } from '../../src/orders/state/docs';
import { ASSIGNMENT, FULFILMENT, findTransitions, GUARD_DOCS, PAYMENT, PRESCRIPTION } from '../../src/orders/state/transitions';
import { canonicalJson } from '../../src/orders/idempotency.service';
import { maxChangeBps, normalisePriceValue } from '../../src/pricing/price-values';
import { getPriceType } from '../../src/pricing/registry';

describe('order state tables (§5)', () => {
  it('never lets a verified payment become failed or expired', () => {
    expect(findTransitions('PAYMENT', 'SUCCEEDED', 'FAILED')).toHaveLength(0);
    expect(findTransitions('PAYMENT', 'SUCCEEDED', 'EXPIRED')).toHaveLength(0);
  });
  it('parcels skip merchant states; only the system moves them', () => {
    const t = findTransitions('FULFILMENT', 'PLACED', 'READY_FOR_PICKUP');
    expect(t).toHaveLength(1);
    expect(t[0]?.actors).toEqual(['SYSTEM']);
    expect(t[0]?.guards).toContain('parcelOrder');
  });
  it('terminal states have no way out', () => {
    for (const s of ['DELIVERED', 'COLLECTED', 'CANCELLED', 'FAILED']) expect(FULFILMENT.some((t) => t.from.includes(s as never))).toBe(false);
    expect(PAYMENT.some((t) => t.from.includes('REFUNDED'))).toBe(false);
  });
  it('every guard used is documented', () => {
    for (const t of [...FULFILMENT, ...PAYMENT, ...ASSIGNMENT, ...PRESCRIPTION]) for (const g of t.guards) expect(GUARD_DOCS[g]).toBeTruthy();
  });
});

describe('price values and approval threshold (§16.38)', () => {
  const fee = getPriceType('delivery.distanceFee')!;
  it('stores amounts as strings and flags values outside the guard range', () => {
    const r = normalisePriceValue(fee, { baseMinor: 500, perKmMinor: '50000', minimumMinor: '500', maximumMinor: null, bands: null });
    expect(r.value.baseMinor).toBe('500');
    expect(r.outsideGuard).toEqual(['perKmMinor']);
    expect(() => normalisePriceValue(fee, { baseMinor: -1, perKmMinor: 1, minimumMinor: 0 })).toThrow();
    expect(() => normalisePriceValue(fee, { baseMinor: 1, perKmMinor: 1, minimumMinor: 0, extra: 1 })).toThrow();
  });
  it('measures the largest relative change in basis points', () => {
    const a = { baseMinor: '500', perKmMinor: '100', minimumMinor: '500', maximumMinor: null, bands: null };
    expect(maxChangeBps(fee, a, { ...a, perKmMinor: '110' })).toBe(1000);
    expect(maxChangeBps(fee, a, { ...a, baseMinor: '600' })).toBe(2000);
    expect(maxChangeBps(fee, a, a)).toBe(0);
  });
});

describe('idempotency payload hashing (§6)', () => {
  it('is independent of key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [1, 2] } })).toBe(canonicalJson({ a: { c: [1, 2], d: 2 }, b: 1 }));
  });
});

describe('docs/state-machines.md', () => {
  it('matches the transition tables (run `pnpm --filter @yetari/api docs:states`)', () => {
    expect(readFileSync(join(__dirname, '../../../../docs/state-machines.md'), 'utf8')).toBe(renderStateMachinesDoc());
  });
});
