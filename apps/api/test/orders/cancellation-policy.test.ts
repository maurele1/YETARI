import { describe, expect, it } from 'vitest';
import type { Order } from '../../src/generated/prisma/client';
import { CancellationService } from '../../src/orders/cancellation/cancellation.service';
import { decide, stageOf, type CancellationFees, type PolicyOrder, type PolicyRequest } from '../../src/orders/cancellation/policy';

// §16.40: cancellation by stage and actor, fees capped at what was paid, compensations, balanced journals.

const fees: CancellationFees = {
  preparingItemsBps: 5000,
  readyItemsBps: 10000,
  deliveryFeeBps: 5000,
  pickupNoShowBps: 5000,
  parcelArrivedFeeMinor: 300n,
  failedReturnFeeMinor: 200n,
  merchantShareBps: 10000,
  riderCompensationMinor: 300n,
};

const order = (o: Partial<PolicyOrder> = {}): PolicyOrder => ({
  type: 'FOOD',
  fulfilmentMethod: 'DELIVERY',
  fulfilmentStatus: 'PREPARING',
  riderAssigned: false,
  arrivedAtPickup: false,
  paidMinor: 6000n,
  itemsMinor: 5000n,
  deliveryMinor: 1000n,
  ...o,
});
const req = (r: Partial<PolicyRequest> = {}): PolicyRequest => ({ kind: 'CANCELLED', actor: 'CUSTOMER', withinFreeWindow: false, ...r });
const allowed = (d: ReturnType<typeof decide>) => {
  if (!d.allowed) throw new Error(`refused: ${d.refusal}`);
  return d;
};

describe('stageOf', () => {
  it('maps statuses to the §16.26 stages', () => {
    expect(stageOf(order({ fulfilmentStatus: 'CREATED' }))).toBe('NOT_PLACED');
    expect(stageOf(order({ fulfilmentStatus: 'PLACED' }))).toBe('BEFORE_ACCEPTANCE');
    expect(stageOf(order({ fulfilmentStatus: 'MERCHANT_ACCEPTED' }))).toBe('PREPARING');
    expect(stageOf(order({ fulfilmentStatus: 'PREPARING', riderAssigned: true }))).toBe('READY');
    expect(stageOf(order({ fulfilmentStatus: 'READY_FOR_PICKUP' }))).toBe('READY');
    expect(stageOf(order({ fulfilmentStatus: 'PICKED_UP' }))).toBe('ON_THE_WAY');
    expect(stageOf(order({ fulfilmentMethod: 'PICKUP', fulfilmentStatus: 'READY_FOR_PICKUP' }))).toBe('PICKUP_READY');
    expect(stageOf(order({ type: 'PARCEL', fulfilmentStatus: 'PLACED' }))).toBe('PARCEL_BEFORE_PICKUP');
    expect(stageOf(order({ type: 'PARCEL', fulfilmentStatus: 'PLACED', riderAssigned: true, arrivedAtPickup: true }))).toBe('PARCEL_RIDER_AT_SENDER');
    expect(stageOf(order({ type: 'PARCEL', fulfilmentStatus: 'PICKED_UP' }))).toBe('PARCEL_PICKED_UP');
  });
});

describe('decide: customer', () => {
  it('is free before the merchant accepts, with a full refund', () => {
    const d = allowed(decide(order({ fulfilmentStatus: 'PLACED' }), fees, req()));
    expect(d).toMatchObject({ fault: 'NONE', feeMinor: 0n, refundMinor: 6000n, merchantCompMinor: 0n, riderCompMinor: 0n, stockConsumed: false });
  });

  it('is free within the free window after acceptance, then charges part of the items', () => {
    expect(allowed(decide(order(), fees, req({ withinFreeWindow: true }))).feeMinor).toBe(0n);
    const d = allowed(decide(order(), fees, req()));
    expect(d).toMatchObject({ fault: 'CUSTOMER', feeMinor: 2500n, refundMinor: 3500n, merchantCompMinor: 2500n, stockConsumed: true });
  });

  it('pays the items and half the delivery once a rider is assigned; the rider is compensated', () => {
    const d = allowed(decide(order({ riderAssigned: true }), fees, req()));
    expect(d).toMatchObject({ stage: 'READY', feeMinor: 5500n, refundMinor: 500n, merchantCompMinor: 5000n, riderCompMinor: 300n, compensationPayer: 'CUSTOMER_FEE' });
  });

  it('cannot cancel once the rider is on the way', () => {
    expect(decide(order({ fulfilmentStatus: 'PICKED_UP' }), fees, req())).toMatchObject({ allowed: false, refusal: 'CANCELLATION_NOT_ALLOWED' });
    expect(decide(order({ type: 'PARCEL', fulfilmentStatus: 'PICKED_UP' }), fees, req())).toMatchObject({ allowed: false });
  });

  it('cancels for free when no rider is found, only while the alert is open', () => {
    const o = order({ fulfilmentStatus: 'READY_FOR_PICKUP' });
    expect(allowed(decide(o, fees, req({ reasonCode: 'NO_RIDER_FOUND', noRiderAlertOpen: true })))).toMatchObject({ fault: 'PLATFORM', feeMinor: 0n, refundMinor: 6000n });
    expect(allowed(decide(o, fees, req({ reasonCode: 'NO_RIDER_FOUND', noRiderAlertOpen: false }))).fault).toBe('CUSTOMER');
  });

  it('never charges more than was paid (unpaid order: no fee, merchant share capped)', () => {
    const d = allowed(decide(order({ paidMinor: 0n, riderAssigned: true }), fees, req()));
    expect(d).toMatchObject({ feeDueMinor: 5500n, feeMinor: 0n, refundMinor: 0n, merchantCompMinor: 0n, riderCompMinor: 300n });
  });

  it('pays the arrival fee when the parcel rider is already at the sender', () => {
    const d = allowed(decide(order({ type: 'PARCEL', fulfilmentStatus: 'PLACED', riderAssigned: true, arrivedAtPickup: true, itemsMinor: 0n, paidMinor: 1500n }), fees, req()));
    expect(d).toMatchObject({ feeMinor: 300n, refundMinor: 1200n, riderCompMinor: 300n });
  });
});

describe('decide: merchant, rider, support, system', () => {
  it('a merchant cancelling is the merchant’s fault: full refund, merchant pays the rider’s compensation', () => {
    const d = allowed(decide(order({ riderAssigned: true }), fees, req({ actor: 'MERCHANT', reasonCode: 'OUT_OF_STOCK' })));
    expect(d).toMatchObject({ fault: 'MERCHANT', feeMinor: 0n, refundMinor: 6000n, riderCompMinor: 300n, compensationPayer: 'MERCHANT', stockConsumed: false });
  });

  it('a pickup no-show is charged only after the hold time', () => {
    const o = order({ fulfilmentMethod: 'PICKUP', fulfilmentStatus: 'READY_FOR_PICKUP', deliveryMinor: 0n, paidMinor: 5000n });
    expect(allowed(decide(o, fees, req({ actor: 'MERCHANT', reasonCode: 'PICKUP_NO_SHOW', pickupHoldOver: false }))).fault).toBe('MERCHANT');
    const d = allowed(decide(o, fees, req({ actor: 'SYSTEM', reasonCode: 'PICKUP_NO_SHOW', pickupHoldOver: true })));
    expect(d).toMatchObject({ fault: 'CUSTOMER', feeMinor: 2500n, refundMinor: 2500n });
  });

  it('a rider may only fail a delivery; an unreachable recipient pays for meals, other goods pay the return', () => {
    expect(decide(order({ fulfilmentStatus: 'PICKED_UP' }), fees, req({ actor: 'RIDER' }))).toMatchObject({ allowed: false });
    const meal = allowed(decide(order({ fulfilmentStatus: 'PICKED_UP' }), fees, req({ kind: 'FAILED', actor: 'RIDER', reasonCode: 'RECIPIENT_UNREACHABLE' })));
    expect(meal).toMatchObject({ fault: 'CUSTOMER', feeMinor: 6000n, refundMinor: 0n, stockConsumed: false });
    const shop = allowed(decide(order({ type: 'SHOP', fulfilmentStatus: 'PICKED_UP' }), fees, req({ kind: 'FAILED', actor: 'RIDER', reasonCode: 'RECIPIENT_UNREACHABLE' })));
    expect(shop).toMatchObject({ feeMinor: 1200n, refundMinor: 4800n, merchantCompMinor: 0n });
    const incident = allowed(decide(order({ fulfilmentStatus: 'PICKED_UP' }), fees, req({ kind: 'FAILED', actor: 'RIDER', reasonCode: 'INCIDENT' })));
    expect(incident).toMatchObject({ fault: 'NONE', feeMinor: 0n, refundMinor: 6000n });
  });

  it('support must say whose fault it is and may waive the fee; nobody else can waive', () => {
    expect(decide(order(), fees, req({ actor: 'SUPPORT' }))).toMatchObject({ allowed: false, refusal: 'FAULT_REQUIRED' });
    expect(allowed(decide(order(), fees, req({ actor: 'SUPPORT', fault: 'CUSTOMER', waiveFee: true }))).feeMinor).toBe(0n);
    expect(allowed(decide(order(), fees, req({ actor: 'SUPPORT', fault: 'CUSTOMER' }))).feeMinor).toBe(2500n);
    expect(allowed(decide(order(), fees, req({ waiveFee: true }))).feeMinor).toBe(2500n);
  });

  it('the system’s acceptance timeout is the merchant’s fault', () => {
    expect(allowed(decide(order({ fulfilmentStatus: 'PLACED' }), fees, req({ actor: 'SYSTEM', reasonCode: 'MERCHANT_ACCEPTANCE_TIMEOUT' }))).fault).toBe('MERCHANT');
  });
});

describe('journal lines', () => {
  const svc = new CancellationService(null as never, null as never, null as never, null as never, null as never);
  const o = { paymentMethod: 'MTN_MOMO', merchantId: 'm1' } as unknown as Order;
  const sum = (lines: Array<{ amountMinor: bigint }>) => lines.reduce((s, l) => s + l.amountMinor, 0n);

  it('always balance, whoever is at fault', () => {
    const cases: Array<[PolicyOrder, PolicyRequest]> = [
      [order({ fulfilmentStatus: 'PLACED' }), req()],
      [order({ riderAssigned: true }), req()],
      [order({ riderAssigned: true }), req({ actor: 'MERCHANT' })],
      [order({ riderAssigned: true, paidMinor: 0n }), req()],
      [order({ fulfilmentStatus: 'PICKED_UP' }), req({ kind: 'FAILED', actor: 'RIDER', reasonCode: 'RECIPIENT_UNREACHABLE' })],
    ];
    for (const [po, r] of cases) {
      const lines = svc.journalLines(o, po.paidMinor, allowed(decide(po, fees, r)), 'r1');
      expect(sum(lines)).toBe(0n);
    }
  });

  it('customer at fault after assignment: refund, merchant and rider paid, the platform keeps the rest', () => {
    const lines = svc.journalLines(o, 6000n, allowed(decide(order({ riderAssigned: true }), fees, req())), 'r1');
    expect(Object.fromEntries(lines.map((l) => [l.accountId, l.amountMinor]))).toEqual({
      'PROVIDER_CLEARING:MTN_MOMO': 6000n,
      CUSTOMER_REFUNDS: -500n,
      'MERCHANT_PAYABLE:m1': -5000n,
      'RIDER_PAYABLE:r1': -300n,
      PLATFORM_COMMISSION: -200n,
    });
  });

  it('merchant at fault: the merchant funds the rider’s compensation', () => {
    const lines = svc.journalLines(o, 6000n, allowed(decide(order({ riderAssigned: true }), fees, req({ actor: 'MERCHANT' }))), 'r1');
    expect(Object.fromEntries(lines.map((l) => [l.accountId, l.amountMinor]))).toEqual({
      'PROVIDER_CLEARING:MTN_MOMO': 6000n,
      CUSTOMER_REFUNDS: -6000n,
      'RIDER_PAYABLE:r1': -300n,
      'MERCHANT_PAYABLE:m1': 300n,
    });
  });
});
