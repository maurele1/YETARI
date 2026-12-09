import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import * as D from '../../src/contracts/delivery-schemas';
import * as X from '../../src/contracts/exceptions-schemas';
import { ExceptionsService } from '../../src/exceptions/exceptions.service';
import { GeoRepository } from '../../src/geo/geo.repository';
import { RefundsService } from '../../src/money/refunds.service';
import { OrderStateService } from '../../src/orders/state/order-state.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RulesService } from '../../src/rules/rules.service';
import { bootApp, createTestCountry, removeTestCountry } from './support/app';
import { customerSession, memberSession, staffSession, type TestPerson } from './support/auth';
import { dropoff, openDeliveries, seedStore, STORE_PIN } from './support/catalogue';

const CODE = 'XE';
const SYSTEM = { type: 'SYSTEM' as const, id: null };
const HOUR = 3_600_000;
const later = (ms = 24 * HOUR) => new Date(Date.now() + ms);

/**
 * Cancellations, exceptions and capacity (step 1.7b, §16.40): cancellation by
 * stage and actor with fees, refunds as separate records, stock and balanced
 * append-only ledger journals (§16.26, §7.5, §8.1); exception timers and
 * watchdogs with their automatic actions (§16.27); vehicle capacity in quotes
 * and dispatch (§16.28).
 */
describe('Cancellations, exceptions and capacity', () => {
  let app: INestApplication;
  let t: { code: string; cityId: string; zoneId: string };
  let admin: TestPerson;
  let ops: TestPerson;
  let customer: TestPerson;
  let owner: TestPerson;
  let seeded: Awaited<ReturnType<typeof seedStore>>;
  const http = () => request(app.getHttpServer());
  const prisma = () => app.get(PrismaService);
  const state = () => app.get(OrderStateService);
  const exceptions = () => app.get(ExceptionsService);
  const conforms = (schema: z.ZodType, body: unknown) => expect(schema.safeParse(body).error?.issues ?? []).toEqual([]);
  let n = 0;
  const key = () => `exc-key-${Date.now()}-${(n += 1)}`;
  const setRule = (k: string, value: unknown) => app.get(RulesService).change({ key: k, scopeLevel: 'COUNTRY', scopeId: CODE, value, reason: 'test' }, { id: 'test' });
  const move = (who: TestPerson, id: string, body: Record<string, unknown>) => http().post(`/v1/orders/${id}/transitions`).set(who.auth).send(body);
  const order = (id: string) => prisma().order.findUniqueOrThrow({ where: { id } });
  const openIssue = (orderId: string, kind: string) => prisma().orderIssue.findFirst({ where: { orderId, kind, status: { not: 'RESOLVED' } } });
  /** Issues are opened by listeners after the response; wait for them. */
  async function waitFor<T>(what: string, read: () => Promise<T>, ok: (v: T) => boolean = (v) => v !== null && v !== undefined, timeoutMs = 5000): Promise<T> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const v = await read();
      if (ok(v)) return v;
      if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  const balance = async (orderId: string) => {
    const entries = await prisma().ledgerEntry.findMany({ where: { journal: { orderId } } });
    return entries.reduce((s, e) => s + e.amountMinor, 0n);
  };

  function quote(body: Record<string, unknown> = {}) {
    const p = seeded.products[1];
    return http()
      .post('/v1/quotes')
      .set(customer.auth)
      .send({ type: 'FOOD', fulfilmentMethod: 'DELIVERY', storeId: seeded.store.id, items: [{ productId: p.id, quantity: 2, modifierIds: [] }], dropoff: dropoff(), paymentMethod: 'MTN_MOMO', ...body });
  }

  /** A placed order, paid online unless `paid: false`; `accept` lets the store accept it. */
  async function placeOrder(opts: { paid?: boolean; accept?: boolean; quote?: Record<string, unknown> } = {}) {
    const q = (await quote(opts.quote).expect(201)).body;
    const o = (await http().post('/v1/orders').set(customer.auth).set('Idempotency-Key', key()).send({ quoteId: q.id }).expect(201)).body as { id: string; number: string; total: { amountMinor: string } };
    if (opts.paid !== false && q.payee.chargedBy === 'PLATFORM') {
      await state().transition(o.id, { machine: 'PAYMENT', to: 'PENDING', actor: SYSTEM });
      await state().transition(o.id, { machine: 'PAYMENT', to: 'SUCCEEDED', actor: SYSTEM, reason: 'provider verified' });
    }
    if (opts.accept) await move(owner, o.id, { machine: 'FULFILMENT', to: 'MERCHANT_ACCEPTED', as: 'MERCHANT' }).expect(200);
    return o;
  }

  async function rider(opts: { equipment?: string[] } = {}) {
    const r = await memberSession(app, [{ role: 'RIDER', scopeType: 'CITY', scopeId: t.cityId }], 'rider');
    await http().put(`/v1/admin/riders/${r.userId}/approval`).set(admin.auth).send({ status: 'APPROVED', reason: 'Dossier complet (test)' }).expect(200);
    if (opts.equipment) await http().put(`/v1/admin/riders/${r.userId}/vehicle`).set(admin.auth).send({ vehicleType: 'MOTO', equipment: opts.equipment, reason: 'Équipement vérifié' }).expect(200);
    await http().put('/v1/rider/availability').set(r.auth).send({ availability: 'ONLINE' }).expect(200);
    await http().post('/v1/rider/locations').set(r.auth).send({ points: [{ ...STORE_PIN, accuracyMeters: 10, at: new Date().toISOString() }] }).expect(200);
    return r;
  }

  /** Accepted, assigned to a fresh rider by hand, prepared and picked up. */
  async function onTheWay() {
    const o = await placeOrder({ accept: true });
    const r = await rider();
    await http().post(`/v1/admin/orders/${o.id}/dispatch`).set(admin.auth).send({ riderId: r.userId, reason: 'Livreur le plus proche' }).expect(201);
    const offer = await prisma().dispatchOffer.findFirstOrThrow({ where: { orderId: o.id, riderId: r.userId, outcome: 'PENDING' } });
    await http().post(`/v1/rider/offers/${offer.id}/accept`).set(r.auth).expect(200);
    await move(owner, o.id, { machine: 'FULFILMENT', to: 'PREPARING', as: 'MERCHANT' }).expect(200);
    await move(owner, o.id, { machine: 'FULFILMENT', to: 'READY_FOR_PICKUP', as: 'MERCHANT' }).expect(200);
    await http().post(`/v1/rider/jobs/${o.id}/pickup`).set(r.auth).send({}).expect(200);
    return { o, r };
  }

  beforeAll(async () => {
    app = await bootApp();
    t = await createTestCountry(app, CODE);
    await openDeliveries(app, CODE);
    admin = await staffSession(app, { permissions: ['*'] });
    ops = await staffSession(app, { position: 'cityManager', scopeType: 'CITY', scopeId: t.cityId });
    customer = await customerSession(app);
    seeded = await seedStore(app, admin, t);
    owner = await memberSession(app, [{ role: 'MERCHANT_OWNER', scopeType: 'MERCHANT', scopeId: seeded.merchant.id }]);
  });

  afterAll(async () => {
    await removeTestCountry(app, CODE).catch(() => undefined);
    await app.close();
  });

  describe('cancellation policies (§16.26)', () => {
    it('before acceptance the customer cancels for free: full refund record, balanced journal, nothing to the merchant', async () => {
      const o = await placeOrder();
      const preview = (await http().get(`/v1/orders/${o.id}/cancellation`).set(customer.auth).expect(200)).body;
      conforms(X.CancellationPreview, preview);
      expect(preview).toMatchObject({ allowed: true, stage: 'BEFORE_ACCEPTANCE', fee: { amountMinor: '0' }, refund: { amountMinor: o.total.amountMinor } });
      const c = (await move(customer, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'CUSTOMER' }).expect(200)).body;
      expect(c).toMatchObject({ fulfilmentStatus: 'CANCELLED', paymentStatus: 'REFUND_PENDING' });

      const money = (await http().get(`/v1/admin/orders/${o.id}/money`).set(admin.auth).expect(200)).body;
      conforms(X.OrderMoney, money);
      expect(money.cancellation).toMatchObject({ stage: 'BEFORE_ACCEPTANCE', fault: 'NONE', fee: { amountMinor: '0' }, refund: { amountMinor: o.total.amountMinor } });
      expect(money.refunds).toEqual([expect.objectContaining({ amount: { amountMinor: o.total.amountMinor, currency: 'XAF' }, status: 'APPROVED', approvedByPolicy: true })]);
      expect(money.journals).toHaveLength(1);
      expect(money.journals[0].purpose).toBe('ORDER_CANCELLATION');
      expect(await balance(o.id)).toBe(0n);
      // Reserved stock is released (nothing consumed).
      const moves = await prisma().stockMovement.findMany({ where: { orderId: o.id } });
      expect(moves.filter((m) => m.kind === 'SOLD')).toHaveLength(0);
      const tracking = (await http().get(`/v1/orders/${o.id}/tracking`).set(customer.auth).expect(200)).body;
      conforms(D.Tracking, tracking);
      expect(tracking.cancellation).toMatchObject({ fault: 'NONE', refund: { amountMinor: o.total.amountMinor } });
    });

    it('after the free window the customer pays part of the items; the merchant gets its share and the journal still balances', async () => {
      await setRule('cancellations.customerFreeWindow', 0);
      const o = await placeOrder({ accept: true });
      const full = await order(o.id);
      const preview = (await http().get(`/v1/orders/${o.id}/cancellation`).set(customer.auth).expect(200)).body;
      expect(preview).toMatchObject({ allowed: true, stage: 'PREPARING', fault: 'CUSTOMER' });
      const fee = BigInt(preview.fee.amountMinor);
      expect(fee).toBe(full.subtotalMinor / 2n); // preparingItemsBps 5000 by default
      await move(customer, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'CUSTOMER' }).expect(200);
      const c = await prisma().orderCancellation.findUniqueOrThrow({ where: { orderId: o.id } });
      expect(c).toMatchObject({ feeMinor: fee, refundMinor: full.totalMinor - fee, merchantCompMinor: fee, stockConsumed: true });
      const entries = await prisma().ledgerEntry.findMany({ where: { journal: { orderId: o.id } } });
      expect(entries.find((e) => e.accountId === `MERCHANT_PAYABLE:${seeded.merchant.id}`)?.amountMinor).toBe(-fee);
      expect(await balance(o.id)).toBe(0n);
      await setRule('cancellations.customerFreeWindow', 120);
    });

    it('the customer cannot cancel once the rider is on the way; support can, saying whose fault it is', async () => {
      const { o } = await onTheWay();
      expect((await http().get(`/v1/orders/${o.id}/cancellation`).set(customer.auth).expect(200)).body).toMatchObject({ allowed: false, refusal: 'CANCELLATION_NOT_ALLOWED', stage: 'ON_THE_WAY' });
      // The transition table already refuses the customer after pickup (§5).
      expect((await move(customer, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'CUSTOMER' }).expect(403)).body.code).toBe('ACTOR_NOT_ALLOWED');
      expect((await move(ops, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'SUPPORT', reason: 'Accident du livreur' }).expect(409)).body.code).toBe('FAULT_REQUIRED');
      const c = (await move(ops, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'SUPPORT', reason: 'Accident du livreur', fault: 'RIDER' }).expect(200)).body;
      expect(c.fulfilmentStatus).toBe('CANCELLED');
      const s = await prisma().orderCancellation.findUniqueOrThrow({ where: { orderId: o.id } });
      expect(s).toMatchObject({ fault: 'RIDER', feeMinor: 0n, riderCompMinor: 0n });
      expect(s.refundMinor).toBe((await order(o.id)).totalMinor);
    });

    it('the ledger and settlements are append-only, and a refund can never exceed what was captured', async () => {
      const o = await placeOrder();
      await move(customer, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'CUSTOMER' }).expect(200);
      const j = await prisma().ledgerJournal.findFirstOrThrow({ where: { orderId: o.id } });
      await expect(prisma().ledgerEntry.updateMany({ where: { journalId: j.id }, data: { amountMinor: 1n } })).rejects.toThrow();
      await expect(prisma().ledgerJournal.deleteMany({ where: { id: j.id } })).rejects.toThrow();
      await expect(prisma().orderCancellation.update({ where: { orderId: o.id }, data: { feeMinor: 1n } })).rejects.toThrow();
      // An unbalanced journal is refused at commit.
      await expect(
        prisma().$transaction(async (tx) => {
          const bad = await tx.ledgerJournal.create({ data: { purpose: 'TEST', sourceType: 'test', sourceEventId: key(), countryCode: CODE, currency: 'XAF' } });
          await tx.ledgerEntry.create({ data: { journalId: bad.id, accountId: 'ADJUSTMENTS', amountMinor: 5n, currency: 'XAF' } });
        }),
      ).rejects.toThrow();
      const full = await order(o.id);
      await expect(
        prisma().$transaction((tx) => app.get(RefundsService).request(tx, full, { amountMinor: 1n, reason: 'extra', idempotencyKey: key(), requestedBy: admin.userId, approvedByPolicy: false })),
      ).rejects.toMatchObject({ response: { code: 'REFUND_EXCEEDS_CAPTURED' } });
    });

    it('a refund confirmed by the provider posts its journal and closes the payment; a failed one goes to finance', async () => {
      const a = await placeOrder();
      await move(customer, a.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'CUSTOMER' }).expect(200);
      const ra = await prisma().refund.findFirstOrThrow({ where: { orderId: a.id } });
      await http().post(`/v1/dev/refunds/${ra.id}/result`).set(admin.auth).send({ succeeded: true, providerReference: 'prov-1' }).expect(200);
      // Repeating the provider's answer changes nothing (§2A.8).
      await http().post(`/v1/dev/refunds/${ra.id}/result`).set(admin.auth).send({ succeeded: true, providerReference: 'prov-1' }).expect(200);
      expect((await order(a.id)).paymentStatus).toBe('REFUNDED');
      expect(await prisma().ledgerJournal.count({ where: { orderId: a.id, purpose: 'REFUND' } })).toBe(1);
      expect(await balance(a.id)).toBe(0n);

      const b = await placeOrder();
      await move(customer, b.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'CUSTOMER' }).expect(200);
      const rb = await prisma().refund.findFirstOrThrow({ where: { orderId: b.id } });
      await http().post(`/v1/dev/refunds/${rb.id}/result`).set(admin.auth).send({ succeeded: false, failureReason: 'WALLET_CLOSED' }).expect(200);
      const issue = await waitFor('refund issue', () => openIssue(b.id, 'REFUND_FAILED'));
      expect(issue).toMatchObject({ owner: 'FINANCE' });
    });
  });

  describe('exception timers and watchdogs (§16.27)', () => {
    it('a silent merchant gets a reminder, then the order is cancelled at the merchant’s cost with a full refund', async () => {
      const o = await placeOrder();
      const i = await waitFor('merchant timer', () => openIssue(o.id, 'MERCHANT_NO_RESPONSE'));
      expect(i).toMatchObject({ owner: 'MERCHANT', step: 0 });
      expect(i?.dueAt).not.toBeNull();
      await exceptions().due(i!.id, later());
      const reminded = await prisma().orderIssue.findUniqueOrThrow({ where: { id: i!.id } });
      expect(reminded).toMatchObject({ status: 'ESCALATED', owner: 'OPS', step: 1 });
      expect((await order(o.id)).fulfilmentStatus).toBe('PLACED');
      await exceptions().due(i!.id, later());
      expect((await order(o.id)).fulfilmentStatus).toBe('CANCELLED');
      expect(await prisma().orderCancellation.findUniqueOrThrow({ where: { orderId: o.id } })).toMatchObject({ actorType: 'SYSTEM', reasonCode: 'MERCHANT_ACCEPTANCE_TIMEOUT', fault: 'MERCHANT', feeMinor: 0n });
    });

    it('a merchant rejection is recorded, refunded in full, and repeated rejections flag the store', async () => {
      await setRule('exceptions.merchantRejectionsFlag', 2);
      for (let k = 0; k < 2; k += 1) {
        const o = await placeOrder();
        await move(owner, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'MERCHANT', reason: 'Plus de gaz' }).expect(200);
        expect(await waitFor('rejection', () => prisma().orderIssue.findFirst({ where: { orderId: o.id, kind: 'MERCHANT_REJECTED' } }))).toMatchObject({ status: 'RESOLVED', resolution: 'FULL_REFUND' });
        expect((await prisma().orderCancellation.findUniqueOrThrow({ where: { orderId: o.id } })).feeMinor).toBe(0n);
      }
      const flagged = await waitFor('reliability flag', () => prisma().orderIssue.findFirst({ where: { kind: 'MERCHANT_RELIABILITY', status: { not: 'RESOLVED' }, order: { storeId: seeded.store.id } } }));
      expect(flagged?.data).toMatchObject({ storeId: seeded.store.id, rejections: 2 });
      const list = (await http().get(`/v1/admin/issues?city=${t.cityId}`).set(ops.auth).expect(200)).body;
      for (const row of list) conforms(X.IssueDto, row);
      expect(list.some((x: { kind: string }) => x.kind === 'MERCHANT_RELIABILITY')).toBe(true);
      const resolved = (await http().post(`/v1/admin/issues/${flagged!.id}/resolve`).set(ops.auth).send({ resolution: 'Boutique appelée, problème de gaz réglé' }).expect(200)).body;
      expect(resolved.status).toBe('RESOLVED');
      await setRule('exceptions.merchantRejectionsFlag', 3);
    });

    it('no rider found: the customer may keep waiting or cancel for free', async () => {
      const o = await placeOrder({ accept: true });
      await exceptions().open(await order(o.id), 'NO_RIDER_FOUND');
      const tracking = (await http().get(`/v1/orders/${o.id}/tracking`).set(customer.auth).expect(200)).body;
      expect(tracking.issue).toMatchObject({ kind: 'NO_RIDER_FOUND' });
      await http().post(`/v1/orders/${o.id}/no-rider`).set(customer.auth).send({ choice: 'WAIT' }).expect(200);
      expect((await openIssue(o.id, 'NO_RIDER_FOUND'))?.data).toMatchObject({ customerChoice: 'WAIT' });
      const c = (await http().post(`/v1/orders/${o.id}/no-rider`).set(customer.auth).send({ choice: 'CANCEL' }).expect(200)).body;
      expect(c.fulfilmentStatus).toBe('CANCELLED');
      expect(await prisma().orderCancellation.findUniqueOrThrow({ where: { orderId: o.id } })).toMatchObject({ fault: 'PLATFORM', feeMinor: 0n });
      expect((await http().post(`/v1/orders/${o.id}/no-rider`).set(customer.auth).send({ choice: 'CANCEL' }).expect(409)).body.code).toBe('NO_RIDER_ALERT_CLOSED');
    });

    it('an unreachable recipient: the rider waits at the door before failing, then the customer pays for the meal', async () => {
      const { o, r } = await onTheWay();
      expect((await http().post(`/v1/rider/jobs/${o.id}/fail`).set(r.auth).send({ reason: 'Personne', reasonCode: 'RECIPIENT_UNREACHABLE' }).expect(409)).body.code).toBe('WAIT_AT_DOOR_FIRST');
      const rep = (await http().post(`/v1/rider/jobs/${o.id}/issues`).set(r.auth).send({ kind: 'RECIPIENT_UNREACHABLE', note: 'Portail fermé' }).expect(200)).body;
      expect(rep.dueAt).not.toBeNull();
      expect((await http().post(`/v1/rider/jobs/${o.id}/fail`).set(r.auth).send({ reason: 'Personne', reasonCode: 'RECIPIENT_UNREACHABLE' }).expect(409)).body).toMatchObject({ until: rep.dueAt });
      const i = await openIssue(o.id, 'RECIPIENT_UNREACHABLE');
      await exceptions().due(i!.id, later());
      expect(await prisma().orderIssue.findUniqueOrThrow({ where: { id: i!.id } })).toMatchObject({ status: 'ESCALATED', owner: 'OPS' });
      const failed = (await http().post(`/v1/rider/jobs/${o.id}/fail`).set(r.auth).send({ reason: 'Personne après 10 min', reasonCode: 'RECIPIENT_UNREACHABLE' }).expect(200)).body;
      expect(failed.fulfilmentStatus).toBe('FAILED');
      const s = await prisma().orderCancellation.findUniqueOrThrow({ where: { orderId: o.id } });
      expect(s).toMatchObject({ kind: 'FAILED', fault: 'CUSTOMER', refundMinor: 0n });
      expect(await balance(o.id)).toBe(0n);
      // Meals do not travel back: no return issue.
      expect(await openIssue(o.id, 'RETURN_TO_MERCHANT')).toBeNull();
    });

    it('too many wrong codes lock the handover; support sends a fresh code', async () => {
      const { o, r } = await onTheWay();
      const max = (await app.get(RulesService).get('security.handoverCode.maxAttempts', { countryCode: CODE })).value as number;
      const real = (await http().get(`/v1/orders/${o.id}/handover-code`).set(customer.auth).expect(200)).body.code as string;
      const wrong = real === '0000' ? '1111' : '0000';
      for (let k = 0; k < max; k += 1) await http().post(`/v1/rider/jobs/${o.id}/deliver`).set(r.auth).send({ code: wrong.padEnd(real.length, '0') }).expect(409);
      expect((await http().post(`/v1/rider/jobs/${o.id}/deliver`).set(r.auth).send({ code: real }).expect(409)).body.code).toBe('HANDOVER_CODE_LOCKED');
      expect(await openIssue(o.id, 'HANDOVER_CODE_LOCKED')).toMatchObject({ owner: 'SUPPORT' });
      await http().post(`/v1/admin/orders/${o.id}/handover-code/reissue`).set(ops.auth).send({ reason: 'Identité vérifiée par téléphone' }).expect(200);
      expect(await openIssue(o.id, 'HANDOVER_CODE_LOCKED')).toBeNull();
      const fresh = (await http().get(`/v1/orders/${o.id}/handover-code`).set(customer.auth).expect(200)).body.code as string;
      await http().post(`/v1/rider/jobs/${o.id}/deliver`).set(r.auth).send({ code: fresh }).expect(200);
    });

    it('a pickup order not collected is cancelled after the hold time, with the no-show fee', async () => {
      const o = await placeOrder({ accept: true, quote: { fulfilmentMethod: 'PICKUP', dropoff: undefined } });
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'PREPARING', as: 'MERCHANT' }).expect(200);
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'READY_FOR_PICKUP', as: 'MERCHANT' }).expect(200);
      // Before the hold time, a merchant's no-show cancellation is the merchant's cost.
      expect((await http().get(`/v1/orders/${o.id}/cancellation`).set(customer.auth).expect(200)).body).toMatchObject({ stage: 'PICKUP_READY' });
      const i = await openIssue(o.id, 'PICKUP_NOT_COLLECTED');
      expect(i).toMatchObject({ owner: 'CUSTOMER' });
      // The hold time is measured from READY: two hours later (only the clock moves; timers still run).
      vi.useFakeTimers({ toFake: ['Date'], now: later(2 * HOUR) });
      try {
        await exceptions().due(i!.id);
      } finally {
        vi.useRealTimers();
      }
      const s = await prisma().orderCancellation.findUniqueOrThrow({ where: { orderId: o.id } });
      const full = await order(o.id);
      expect(full.fulfilmentStatus).toBe('CANCELLED');
      expect(s).toMatchObject({ actorType: 'SYSTEM', reasonCode: 'PICKUP_NO_SHOW', fault: 'CUSTOMER', feeMinor: full.subtotalMinor / 2n, refundMinor: full.totalMinor - full.subtotalMinor / 2n });
    });

    it('a failed shop delivery goes back to the store; the merchant confirms and tracked stock returns', async () => {
      const shop = await seedStore(app, admin, t, { type: 'SHOP', products: [{ nameFr: 'Sac', nameEn: 'Bag', priceMinor: '8000', status: 'ACTIVE', sizeClass: 'SMALL' }] });
      const shopOwner = await memberSession(app, [{ role: 'MERCHANT_OWNER', scopeType: 'MERCHANT', scopeId: shop.merchant.id }]);
      const q = (await quote({ type: 'SHOP', storeId: shop.store.id, items: [{ productId: shop.products[0].id, quantity: 1, modifierIds: [] }] }).expect(201)).body;
      const o = (await http().post('/v1/orders').set(customer.auth).set('Idempotency-Key', key()).send({ quoteId: q.id }).expect(201)).body;
      await state().transition(o.id, { machine: 'PAYMENT', to: 'PENDING', actor: SYSTEM });
      await state().transition(o.id, { machine: 'PAYMENT', to: 'SUCCEEDED', actor: SYSTEM });
      await move(shopOwner, o.id, { machine: 'FULFILMENT', to: 'MERCHANT_ACCEPTED', as: 'MERCHANT' }).expect(200);
      const r = await rider();
      await http().post(`/v1/admin/orders/${o.id}/dispatch`).set(admin.auth).send({ riderId: r.userId, reason: 'Livreur le plus proche' }).expect(201);
      const offer = await prisma().dispatchOffer.findFirstOrThrow({ where: { orderId: o.id, outcome: 'PENDING' } });
      await http().post(`/v1/rider/offers/${offer.id}/accept`).set(r.auth).expect(200);
      await move(shopOwner, o.id, { machine: 'FULFILMENT', to: 'PREPARING', as: 'MERCHANT' }).expect(200);
      await move(shopOwner, o.id, { machine: 'FULFILMENT', to: 'READY_FOR_PICKUP', as: 'MERCHANT' }).expect(200);
      await http().post(`/v1/rider/jobs/${o.id}/pickup`).set(r.auth).send({}).expect(200);
      await http().post(`/v1/rider/jobs/${o.id}/fail`).set(r.auth).send({ reason: 'Colis refusé', reasonCode: 'REFUSED_AT_DOOR' }).expect(200);
      const s = await prisma().orderCancellation.findUniqueOrThrow({ where: { orderId: o.id } });
      // Goods come back: the customer pays the delivery (and the return fee), not the goods.
      expect(s.fault).toBe('CUSTOMER');
      expect(s.refundMinor).toBeGreaterThanOrEqual((await order(o.id)).subtotalMinor);
      expect(await waitFor('return issue', () => openIssue(o.id, 'RETURN_TO_MERCHANT'))).toMatchObject({ owner: 'RIDER' });
      await http().post(`/v1/orders/${o.id}/return-received`).set(owner.auth).expect(403);
      expect((await http().post(`/v1/orders/${o.id}/return-received`).set(shopOwner.auth).expect(200)).body).toMatchObject({ orderId: o.id });
      expect(await openIssue(o.id, 'RETURN_TO_MERCHANT')).toBeNull();
      expect((await http().post(`/v1/orders/${o.id}/return-received`).set(shopOwner.auth).expect(409)).body.code).toBe('NOTHING_TO_RETURN');
    });

    it('the catalogue lists every exception with its owner, timer and automatic action', async () => {
      const list = (await http().get('/v1/admin/exceptions/catalogue').set(ops.auth).expect(200)).body;
      for (const e of list) conforms(X.ExceptionDefinitionDto, e);
      expect(list.find((e: { kind: string }) => e.kind === 'MERCHANT_NO_RESPONSE')).toMatchObject({ owner: 'MERCHANT', timerRule: 'exceptions.merchantReminderAfter', escalatesTo: 'OPS', automatic: 'YES' });
    });
  });

  describe('vehicle capacity (§16.28)', () => {
    it('quotes refuse what no vehicle in service can carry', async () => {
      const big = await seedStore(app, admin, t, { type: 'SHOP', products: [{ nameFr: 'Frigo', nameEn: 'Fridge', priceMinor: '150000', status: 'ACTIVE', sizeClass: 'BULKY', weightGrams: 60000 }] });
      const body = { type: 'SHOP', storeId: big.store.id, items: [{ productId: big.products[0].id, quantity: 1, modifierIds: [] }] };
      expect((await quote(body).expect(400)).body).toMatchObject({ code: 'NO_VEHICLE_FOR_ORDER', sizeClass: 'BULKY', weightGrams: 60000 });
      // Store pickup needs no vehicle.
      await quote({ ...body, fulfilmentMethod: 'PICKUP', dropoff: undefined }).expect(201);
      // A van in service carries it; the quote records the load.
      await setRule('capacity.vehicleTypes', ['MOTO', 'VAN']);
      const q = (await quote(body).expect(201)).body;
      expect(await prisma().quote.findUniqueOrThrow({ where: { id: q.id } })).toMatchObject({ sizeClass: 'BULKY', weightGrams: 60000, equipment: [] });
      await setRule('capacity.vehicleTypes', ['MOTO']);
    });

    it('dispatch only reaches riders whose vehicle and equipment fit; manual dispatch obeys the same rule', async () => {
      await setRule('capacity.hotBagForFood', true);
      const o = await placeOrder({ accept: true });
      expect((await order(o.id)).equipment).toEqual(['HOT_BAG']);
      const plain = await rider();
      const equipped = await rider({ equipment: ['HOT_BAG'] });
      const candidates = await app.get(GeoRepository).dispatchCandidates({ cityId: t.cityId, orderId: o.id, pickup: STORE_PIN, radiusMeters: 5000, freshnessSeconds: 600, limit: 50, vehicleTypes: ['MOTO'], equipment: ['HOT_BAG'] });
      const ids = candidates.map((c) => c.riderId);
      expect(ids).toContain(equipped.userId);
      expect(ids).not.toContain(plain.userId);
      expect((await http().post(`/v1/admin/orders/${o.id}/dispatch`).set(admin.auth).send({ riderId: plain.userId, reason: 'Essai' }).expect(409)).body.code).toBe('RIDER_VEHICLE_TOO_SMALL');
      await http().post(`/v1/admin/orders/${o.id}/dispatch`).set(admin.auth).send({ riderId: equipped.userId, reason: 'Sac isotherme' }).expect(201);
      const riders = (await http().get(`/v1/admin/riders?city=${t.cityId}`).set(admin.auth).expect(200)).body;
      for (const row of riders) conforms(D.AdminRider, row);
      expect(riders.find((x: { id: string }) => x.id === equipped.userId)).toMatchObject({ vehicleType: 'MOTO', equipment: ['HOT_BAG'] });
      await setRule('capacity.hotBagForFood', false);
    });
  });

  describe('watchdogs (§16.27)', () => {
    it('unpaid orders are cancelled, silent riders and stalled orders are handed to the team', async () => {
      const unpaid = await placeOrder({ paid: false });
      const { o: moving, r } = await onTheWay();
      await prisma().riderPresence.update({ where: { userId: r.userId }, data: { locationAt: new Date(Date.now() - 2 * HOUR) } });
      const report = await exceptions().sweep(later());
      expect(report.unpaid).toBeGreaterThanOrEqual(1);
      expect((await order(unpaid.id)).fulfilmentStatus).toBe('CANCELLED');
      expect(await prisma().orderCancellation.findUniqueOrThrow({ where: { orderId: unpaid.id } })).toMatchObject({ reasonCode: 'UNPAID_TIMEOUT', paidMinor: 0n, refundMinor: 0n });
      expect(await openIssue(moving.id, 'PARTNER_OFFLINE')).not.toBeNull();
      // A position again closes the offline alert at the next sweep.
      await http().post('/v1/rider/locations').set(r.auth).send({ points: [{ ...STORE_PIN, accuracyMeters: 10, at: new Date().toISOString() }] }).expect(200);
      await exceptions().sweep(new Date());
      expect(await openIssue(moving.id, 'PARTNER_OFFLINE')).toBeNull();
    });
  });
});
