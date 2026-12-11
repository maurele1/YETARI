import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as C from '../../src/contracts/schemas';
import { OrderStateService } from '../../src/orders/state/order-state.service';
import { QuoteService } from '../../src/orders/quote.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RulesService } from '../../src/rules/rules.service';
import { bootApp, createTestCountry, removeTestCountry } from './support/app';
import { customerSession, memberSession, staffSession, type TestPerson } from './support/auth';
import { DROP_PIN, dropoff, openDeliveries, OUTSIDE_PIN, seedStore } from './support/catalogue';

const CODE = 'XO';
const SYSTEM = { type: 'SYSTEM' as const, id: null };

/** Catalogue → quote → order → state machines, on a real database (§5, §6, §16.3, §16.7, §16.29, §16.30, §16.44, §16.48). */
describe('Catalogue, quotes and orders', () => {
  let app: INestApplication;
  let t: { code: string; cityId: string; zoneId: string };
  let admin: TestPerson;
  let customer: TestPerson;
  let seeded: Awaited<ReturnType<typeof seedStore>>;
  const http = () => request(app.getHttpServer());
  let n = 0;
  const key = () => `test-key-${Date.now()}-${(n += 1)}`;

  const chicken = () => seeded.products[0];
  const juice = () => seeded.products[1];
  const regular = () => chicken().modifierGroups[0].modifiers[0].id;
  const quoteBody = (over: Record<string, unknown> = {}) => ({
    type: 'FOOD',
    fulfilmentMethod: 'DELIVERY',
    storeId: seeded.store.id,
    items: [{ productId: chicken().id, quantity: 2, modifierIds: [regular()] }, { productId: juice().id, quantity: 1 }],
    dropoff: dropoff(),
    paymentMethod: 'MTN_MOMO',
    ...over,
  });
  const quote = (who: TestPerson, over: Record<string, unknown> = {}) => http().post('/v1/quotes').set(who.auth).send(quoteBody(over));
  const order = (who: TestPerson, quoteId: string, k = key()) => http().post('/v1/orders').set(who.auth).set('Idempotency-Key', k).send({ quoteId });
  /** Responses match the OpenAPI contract the client is generated from (§16.51). */
  const conforms = (schema: z.ZodType, body: unknown) => expect(schema.safeParse(body).error?.issues ?? []).toEqual([]);
  const move = (who: TestPerson, id: string, body: Record<string, unknown>) => http().post(`/v1/orders/${id}/transitions`).set(who.auth).send(body);

  beforeAll(async () => {
    app = await bootApp();
    t = await createTestCountry(app, CODE);
    admin = await staffSession(app, { permissions: ['*'] });
    customer = await customerSession(app);
    seeded = await seedStore(app, admin, t);
  });

  afterAll(async () => {
    await removeTestCountry(app, CODE).catch(() => undefined);
    await app.close();
  });

  describe('catalogue and store readiness (§16.3, §16.29)', () => {
    it('lists only approved, open stores with an active product; shows products with modifiers', async () => {
      const list = await http().get(`/v1/catalogue/stores?city=${t.cityId}`).expect(200);
      expect(list.body.items.map((s: { id: string }) => s.id)).toContain(seeded.store.id);
      const pending = await seedStore(app, admin, t, { approve: false });
      const again = await http().get(`/v1/catalogue/stores?city=${t.cityId}`).expect(200);
      expect(again.body.items.map((s: { id: string }) => s.id)).not.toContain(pending.store.id);
      const detail = await http().get(`/v1/catalogue/stores/${seeded.store.id}`).expect(200);
      conforms(C.StoreDetail, detail.body);
      conforms(C.StoreList, list.body);
      expect(detail.body.products.find((x: { id: string }) => x.id === chicken().id).modifierGroups[0].name).toEqual({ fr: 'Taille', en: 'Size' });
      expect(detail.body.openNow).toBe(true);
    });

    it('a paused store or a holiday hides it and refuses quotes', async () => {
      await http().post(`/v1/admin/stores/${seeded.store.id}/status`).set(admin.auth).send({ status: 'PAUSED', reason: 'test' }).expect(201);
      expect((await quote(customer, { fulfilmentMethod: 'PICKUP', dropoff: undefined, paymentMethod: 'CASH' }).expect(409)).body.code).toBe('STORE_CLOSED');
      await http().post(`/v1/admin/stores/${seeded.store.id}/status`).set(admin.auth).send({ status: 'OPEN', reason: 'test' }).expect(201);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Douala' }).format(new Date());
      await http().put(`/v1/admin/stores/${seeded.store.id}/exceptions`).set(admin.auth).send({ date: today, closed: true, reason: 'Fête' }).expect(200);
      expect((await http().get(`/v1/catalogue/stores/${seeded.store.id}`).expect(200)).body.openNow).toBe(false);
      await http().delete(`/v1/admin/stores/${seeded.store.id}/exceptions/${today}`).set(admin.auth).send({ reason: 'test' }).expect(200);
    });

    it('refuses a store outside every operating zone', async () => {
      const m = (await http().post('/v1/admin/merchants').set(admin.auth).send({ countryCode: CODE, legalName: 'X', displayName: 'X', type: 'SHOP' }).expect(201)).body;
      const r = await http()
        .post(`/v1/admin/merchants/${m.id}/stores`)
        .set(admin.auth)
        .send({ cityId: t.cityId, name: 'Far', category: 'mode', avgPrepMinutes: 5, addressText: 'x', landmark: 'x', quartier: 'x', phone: '699000111', location: OUTSIDE_PIN })
        .expect(400);
      expect(r.body.code).toBe('OUT_OF_ZONE');
    });
  });

  describe('addresses (§12.1)', () => {
    it('saves a manually placed pin with contact, flags out-of-zone pins and low accuracy', async () => {
      const a = await http().post('/v1/me/addresses').set(customer.auth).send(dropoff({ label: 'Maison', accuracyMeters: 30 })).expect(201);
      conforms(C.Address, a.body);
      expect(a.body).toMatchObject({ inZone: true, zoneId: t.zoneId, pinSource: 'MANUAL', contactPhone: '+999612345678' });
      const check = await http().post('/v1/addresses/check').set(customer.auth).send({ location: OUTSIDE_PIN, accuracyMeters: 500 }).expect(200);
      conforms(C.AddressCheck, check.body);
      expect(check.body).toMatchObject({ inZone: false, lowAccuracy: true });
      expect((await http().post('/v1/me/addresses').set(customer.auth).send(dropoff({ contactPhone: '12' })).expect(400)).body.code).toBe('PHONE_INVALID');
      const other = await customerSession(app);
      await http().patch(`/v1/me/addresses/${a.body.id}`).set(other.auth).send({ landmark: 'x' }).expect(404);
    });
  });

  describe('quotes (§16.7, §16.29, §16.30)', () => {
    it('waits for enough riders before offering deliveries (readiness gate)', async () => {
      const r = await quote(customer).expect(409);
      expect(r.body).toMatchObject({ code: 'SERVICE_UNAVAILABLE', reason: 'PARTNERS_NOT_READY' });
      await openDeliveries(app, CODE);
    });

    it('prices from the Pricing center, itemised, with snapshots, routing and an expiry', async () => {
      const r = await quote(customer, { tipMinor: '200' }).expect(201);
      const q = r.body;
      conforms(C.Quote, q);
      expect(q.subtotal).toEqual({ amountMinor: '7500', currency: 'XAF' });
      const kinds = q.lines.map((l: { kind: string }) => l.kind);
      expect(kinds).toEqual(expect.arrayContaining(['ITEMS', 'DELIVERY_FEE', 'TIP']));
      expect(q.routing).toMatchObject({ provider: 'mock', mode: 'MOTO', fallback: false });
      expect(q.dropoff).toMatchObject({ landmark: 'Derrière la station, portail bleu', zoneId: t.zoneId, contactPhone: '+999612345678' });
      expect(q.pickup.storeName).toBe('Chez Test Centre');
      expect(q.items[0]).toMatchObject({ quantity: 2, options: [{ name: { fr: 'Normal', en: 'Regular' } }] });
      expect(new Date(q.expiresAt).getTime()).toBeGreaterThan(Date.now());
      expect(q.payee).toEqual({ chargedBy: 'PLATFORM', receivedBy: 'PLATFORM' });
      const sum = q.lines.filter((l: { included: boolean }) => !l.included).reduce((a: bigint, l: { amount: { amountMinor: string } }) => a + BigInt(l.amount.amountMinor), 0n);
      expect(sum.toString()).toBe(q.total.amountMinor);
    });

    it('rejects out-of-zone drop-offs, mixed stores, bad options, cash deliveries and tips on pickup', async () => {
      expect((await quote(customer, { dropoff: dropoff({ location: OUTSIDE_PIN }) }).expect(400)).body.code).toBe('OUT_OF_ZONE');
      const other = await seedStore(app, admin, t);
      expect((await quote(customer, { items: [{ productId: chicken().id, quantity: 1, modifierIds: [regular()] }, { productId: other.products[1].id, quantity: 1 }] }).expect(400)).body.code).toBe('ONE_STORE_PER_ORDER');
      expect((await quote(customer, { items: [{ productId: chicken().id, quantity: 1 }] }).expect(400)).body.code).toBe('MODIFIERS_INVALID');
      expect((await quote(customer, { paymentMethod: 'CASH' }).expect(400)).body.code).toBe('PAYMENT_METHOD_NOT_ALLOWED');
      expect((await quote(customer, { fulfilmentMethod: 'PICKUP', dropoff: undefined, paymentMethod: 'CASH', tipMinor: '100' }).expect(400)).body.code).toBe('TIP_NOT_ALLOWED');
    });

    it('a zone kill switch stops new quotes at once (§16.29)', async () => {
      const rules = app.get(RulesService);
      await rules.change({ key: 'module.restaurantDelivery', scopeLevel: 'ZONE', scopeId: t.zoneId, value: 'OFF', reason: 'flood' }, { id: 'test' });
      const r = await quote(customer).expect(409);
      expect(r.body).toMatchObject({ code: 'SERVICE_UNAVAILABLE', reason: 'MODULE_OFF', modulesOff: ['restaurantDelivery'] });
      await rules.change({ key: 'module.restaurantDelivery', scopeLevel: 'ZONE', scopeId: t.zoneId, value: null, reason: 'over' }, { id: 'test' });
      await quote(customer).expect(201);
    });
  });

  describe('orders from a quote with an Idempotency-Key (§6)', () => {
    it('requires the key, and the same key returns the same order without a duplicate', async () => {
      const q = (await quote(customer).expect(201)).body;
      expect((await http().post('/v1/orders').set(customer.auth).send({ quoteId: q.id }).expect(400)).body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
      const k = key();
      const first = await order(customer, q.id, k).expect(201);
      const again = await order(customer, q.id, k).expect(201);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body.id).toBe(first.body.id);
      expect(await app.get(PrismaService).order.count({ where: { quoteId: q.id } })).toBe(1);
      expect((await order(customer, q.id).expect(409)).body.code).toBe('QUOTE_ALREADY_USED');
      const q2 = (await quote(customer).expect(201)).body;
      expect((await order(customer, q2.id, k).expect(409)).body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('parallel retries with one key create exactly one order', async () => {
      const q = (await quote(customer).expect(201)).body;
      const k = key();
      const results = await Promise.all(Array.from({ length: 5 }, () => order(customer, q.id, k)));
      const ok = results.filter((r) => r.status === 201);
      expect(ok.length).toBeGreaterThanOrEqual(1);
      expect(new Set(ok.map((r) => r.body.id)).size).toBe(1);
      for (const r of results.filter((x) => x.status !== 201)) expect(r.body.code).toBe('IDEMPOTENCY_IN_PROGRESS');
      expect(await app.get(PrismaService).order.count({ where: { quoteId: q.id } })).toBe(1);
    });

    it('an expired quote or a changed product returns a new quote to confirm (§16.7)', async () => {
      const quotes = app.get(QuoteService);
      const old = await quotes.create(customer.userId, { ...quoteBody({ fulfilmentMethod: 'PICKUP', dropoff: undefined, paymentMethod: 'CASH' }), tipMinor: '0', ageConfirmed: false, items: quoteBody().items.map((i) => ({ modifierIds: [], ...i })) } as never, new Date(Date.now() - 3600_000));
      const r = await order(customer, old.id).expect(409);
      expect(r.body.code).toBe('QUOTE_EXPIRED');
      conforms(C.QuoteConflict, r.body);
      expect(r.body.quote.id).not.toBe(old.id);

      const q = (await quote(customer).expect(201)).body;
      await http().patch(`/v1/admin/products/${juice().id}`).set(admin.auth).send({ priceMinor: '600' }).expect(200);
      const changed = await order(customer, q.id).expect(409);
      expect(changed.body.code).toBe('QUOTE_CHANGED');
      expect(changed.body.quote.subtotal.amountMinor).toBe('7600');
    });

    it('keeps permanent snapshots: later catalogue and address edits never change the order (§2A.6)', async () => {
      const addr = (await http().post('/v1/me/addresses').set(customer.auth).send(dropoff({ landmark: 'Ancien repère' })).expect(201)).body;
      const q = (await quote(customer, { dropoff: { addressId: addr.id } }).expect(201)).body;
      const o = (await order(customer, q.id).expect(201)).body;
      await http().patch(`/v1/admin/products/${chicken().id}`).set(admin.auth).send({ nameFr: 'Poulet renommé', priceMinor: '9999' }).expect(200);
      await http().patch(`/v1/me/addresses/${addr.id}`).set(customer.auth).send({ landmark: 'Nouveau repère' }).expect(200);
      const after = (await http().get(`/v1/orders/${o.id}`).set(customer.auth).expect(200)).body;
      expect(after.items[0].name.fr).toBe('Poulet DG');
      expect(after.dropoff.landmark).toBe('Ancien repère');
      expect(after.total).toEqual(o.total);
      await expect(app.get(PrismaService).order.update({ where: { id: o.id }, data: { totalMinor: 1n } })).rejects.toThrow();
      await http().patch(`/v1/admin/products/${chicken().id}`).set(admin.auth).send({ nameFr: 'Poulet DG', priceMinor: '3500' }).expect(200);
    });

    it('nobody else can read the order', async () => {
      const q = (await quote(customer).expect(201)).body;
      const o = (await order(customer, q.id).expect(201)).body;
      const other = await customerSession(app);
      expect((await http().get(`/v1/orders/${o.id}`).set(other.auth).expect(403)).body.code).toBe('FORBIDDEN');
      expect((await move(other, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'CUSTOMER' }).expect(403)).body.code).toBe('ACTOR_NOT_ALLOWED');
    });
  });

  describe('state machines with audit (§5)', () => {
    let owner: TestPerson;
    beforeAll(async () => {
      owner = await memberSession(app, [{ role: 'MERCHANT_OWNER', scopeType: 'MERCHANT', scopeId: seeded.merchant.id }]);
    });

    it('pickup paid in cash: placed at once, merchant flow, collection needs cash recorded and the pickup code', async () => {
      const q = (await quote(customer, { fulfilmentMethod: 'PICKUP', dropoff: undefined, paymentMethod: 'CASH' }).expect(201)).body;
      expect(q.payee).toEqual({ chargedBy: 'MERCHANT', receivedBy: 'MERCHANT' });
      const o = (await order(customer, q.id).expect(201)).body;
      expect(o).toMatchObject({ fulfilmentStatus: 'PLACED', paymentStatus: 'UNPAID', assignmentStatus: 'UNASSIGNED' });
      expect((await move(customer, o.id, { machine: 'FULFILMENT', to: 'MERCHANT_ACCEPTED', as: 'CUSTOMER' }).expect(403)).body.code).toBe('ACTOR_NOT_ALLOWED');
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'MERCHANT_ACCEPTED', as: 'MERCHANT' }).expect(200);
      // After acceptance the customer may still cancel, for free within the free window (§16.26); the preview says so before they confirm.
      expect((await http().get(`/v1/orders/${o.id}/cancellation`).set(customer.auth).expect(200)).body).toMatchObject({ allowed: true, stage: 'PREPARING', fee: { amountMinor: '0' } });
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'PREPARING', as: 'MERCHANT' }).expect(200);
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'READY_FOR_PICKUP', as: 'MERCHANT' }).expect(200);
      // Pickup orders never enter dispatch.
      expect((await app.get(OrderStateService).transition(o.id, { machine: 'ASSIGNMENT', to: 'OFFERED', actor: SYSTEM }).catch((e) => e.response)).guard).toBe('deliveryOrder');
      expect((await move(owner, o.id, { machine: 'FULFILMENT', to: 'COLLECTED', as: 'MERCHANT' }).expect(409)).body.guard).toBe('handoverVerifiedOrSupport');
      await app.get(PrismaService).order.update({ where: { id: o.id }, data: { handoverVerifiedAt: new Date() } }); // pickup code: step 1.7
      expect((await move(owner, o.id, { machine: 'FULFILMENT', to: 'COLLECTED', as: 'MERCHANT' }).expect(409)).body.guard).toBe('paymentSucceeded');
      await move(owner, o.id, { machine: 'PAYMENT', to: 'SUCCEEDED', as: 'MERCHANT' }).expect(200);
      const done = (await move(owner, o.id, { machine: 'FULFILMENT', to: 'COLLECTED', as: 'MERCHANT' }).expect(200)).body;
      expect(done).toMatchObject({ fulfilmentStatus: 'COLLECTED', paymentStatus: 'SUCCEEDED' });
      conforms(C.Order, done);
      const events = (await http().get(`/v1/orders/${o.id}/events`).set(customer.auth).expect(200)).body;
      for (const e of events) conforms(C.OrderEventDto, e);
      expect(events.map((e: { toState: string }) => e.toState)).toEqual(['CREATED', 'PLACED', 'MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'SUCCEEDED', 'COLLECTED']);
      expect(events[1]).toMatchObject({ actorType: 'SYSTEM', reason: 'PAY_ON_SITE' });
      await expect(app.get(PrismaService).orderEvent.deleteMany({ where: { orderId: o.id } })).rejects.toThrow();
    });

    it('mobile-money delivery waits for payment, then dispatch, pickup and support cancellation with refund and release', async () => {
      const q = (await quote(customer).expect(201)).body;
      const o = (await order(customer, q.id).expect(201)).body;
      expect(o.fulfilmentStatus).toBe('CREATED');
      const state = app.get(OrderStateService);
      expect((await move(owner, o.id, { machine: 'FULFILMENT', to: 'MERCHANT_ACCEPTED', as: 'MERCHANT' }).expect(409)).body.code).toBe('TRANSITION_NOT_ALLOWED');
      await state.transition(o.id, { machine: 'PAYMENT', to: 'PENDING', actor: SYSTEM });
      const paid = await state.transition(o.id, { machine: 'PAYMENT', to: 'SUCCEEDED', actor: SYSTEM, reason: 'provider verified' });
      expect(paid).toMatchObject({ paymentStatus: 'SUCCEEDED', fulfilmentStatus: 'PLACED' });
      await expect(state.transition(o.id, { machine: 'PAYMENT', to: 'FAILED', actor: SYSTEM })).rejects.toMatchObject({ response: { code: 'TRANSITION_NOT_ALLOWED' } });

      const rider = await memberSession(app, [{ role: 'RIDER', scopeType: 'CITY', scopeId: t.cityId }], 'rider');
      const intruder = await memberSession(app, [{ role: 'RIDER', scopeType: 'CITY', scopeId: t.cityId }], 'rider');
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'MERCHANT_ACCEPTED', as: 'MERCHANT' }).expect(200);
      const offered = await state.transition(o.id, { machine: 'ASSIGNMENT', to: 'OFFERED', actor: SYSTEM });
      await app.get(PrismaService).dispatchOffer.create({ data: { orderId: o.id, riderId: rider.userId, assignmentVersion: offered.assignmentVersion, expiresAt: new Date(Date.now() + 60_000) } });
      // Only the rider the job was offered to can take it (§9).
      expect((await move(intruder, o.id, { machine: 'ASSIGNMENT', to: 'ASSIGNED', as: 'RIDER' }).expect(409)).body.guard).toBe('pendingOfferForActor');
      const assigned = (await move(rider, o.id, { machine: 'ASSIGNMENT', to: 'ASSIGNED', as: 'RIDER' }).expect(200)).body;
      expect(assigned.assignmentStatus).toBe('ASSIGNED');
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'PREPARING', as: 'MERCHANT' }).expect(200);
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'READY_FOR_PICKUP', as: 'MERCHANT' }).expect(200);
      // Another rider is not this order's rider at all (§10.1): refused before any transition check.
      expect((await move(intruder, o.id, { machine: 'FULFILMENT', to: 'PICKED_UP', as: 'RIDER' }).expect(403)).body.code).toBe('ACTOR_NOT_ALLOWED');
      // Stale version (resync §12.4).
      expect((await move(rider, o.id, { machine: 'FULFILMENT', to: 'PICKED_UP', as: 'RIDER', version: 1 }).expect(409)).body.code).toBe('VERSION_CONFLICT');

      const support = await staffSession(app, { position: 'supportLead', scopeType: 'CITY', scopeId: t.cityId });
      // Support lead has orders.VIEW but not orders.EDIT.
      expect((await move(support, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'SUPPORT', reason: 'x' }).expect(403)).body.code).toBe('ACTOR_NOT_ALLOWED');
      const ops = await staffSession(app, { position: 'cityManager', scopeType: 'CITY', scopeId: t.cityId });
      expect((await move(ops, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'SUPPORT' }).expect(409)).body.guard).toBe('reasonRequiredUnlessCustomer');
      // Support says whose fault it is (§16.26).
      expect((await move(ops, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'SUPPORT', reason: 'Client injoignable avant ramassage' }).expect(409)).body.code).toBe('FAULT_REQUIRED');
      const cancelled = (await move(ops, o.id, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'SUPPORT', reason: 'Client injoignable avant ramassage', fault: 'PLATFORM' }).expect(200)).body;
      expect(cancelled).toMatchObject({ fulfilmentStatus: 'CANCELLED', paymentStatus: 'REFUND_PENDING', assignmentStatus: 'RELEASED' });
      const events = await app.get(PrismaService).orderEvent.findMany({ where: { orderId: o.id }, orderBy: { createdAt: 'asc' } });
      expect(events.slice(-3).map((e) => `${e.machine}:${e.toState}:${e.actorType}`)).toEqual(['FULFILMENT:CANCELLED:SUPPORT', 'PAYMENT:REFUND_PENDING:SYSTEM', 'ASSIGNMENT:RELEASED:SYSTEM']);
    });

    it('parcels skip merchant states once paid, with declared value, insurance and prohibited contents (§16.44)', async () => {
      const parcel = { contentsCategory: 'DOCUMENTS', declaredValueMinor: '20000', insured: true, sizeClass: 'SMALL', compliesWithRules: true, payer: 'SENDER' };
      const body = { type: 'PARCEL', fulfilmentMethod: 'DELIVERY', storeId: undefined, items: [], pickup: dropoff({ location: { lat: 4.045, lng: 9.695 }, contactName: 'Expéditeur' }), dropoff: dropoff(), parcel, paymentMethod: 'ORANGE_MONEY' };
      expect((await quote(customer, { ...body, parcel: { ...parcel, contentsCategory: 'WEAPONS' } }).expect(400)).body.code).toBe('PARCEL_CONTENTS_PROHIBITED');
      expect((await quote(customer, { ...body, parcel: { ...parcel, compliesWithRules: false } }).expect(400)).body.code).toBe('VALIDATION');
      expect((await quote(customer, { ...body, parcel: { ...parcel, declaredValueMinor: '99000000' } }).expect(400)).body.code).toBe('PARCEL_VALUE_TOO_HIGH');
      const q = (await quote(customer, body).expect(201)).body;
      expect(q.lines.map((l: { kind: string }) => l.kind)).toContain('INSURANCE');
      expect(q.parcel).toMatchObject({ insured: true, liabilityCap: { amountMinor: '20000' } });
      expect(q.pickup.contactName).toBe('Expéditeur');
      const uninsured = (await quote(customer, { ...body, parcel: { ...parcel, insured: false, declaredValueMinor: '100000' } }).expect(201)).body;
      expect(uninsured.parcel.liabilityCap.amountMinor).toBe('25000');
      const o = (await order(customer, q.id).expect(201)).body;
      const state = app.get(OrderStateService);
      await state.transition(o.id, { machine: 'PAYMENT', to: 'PENDING', actor: SYSTEM });
      const paid = await state.transition(o.id, { machine: 'PAYMENT', to: 'SUCCEEDED', actor: SYSTEM });
      expect(paid.fulfilmentStatus).toBe('READY_FOR_PICKUP');
      const events = await app.get(PrismaService).orderEvent.findMany({ where: { orderId: o.id, machine: 'FULFILMENT' }, orderBy: { createdAt: 'asc' } });
      expect(events.map((e) => e.toState)).toEqual(['CREATED', 'PLACED', 'READY_FOR_PICKUP']);
    });

    it('age-restricted items need confirmation at checkout and an ID check at handover (§16.48)', async () => {
      const beer = (await http().post(`/v1/admin/stores/${seeded.store.id}/products`).set(admin.auth).send({ nameFr: 'Bière', nameEn: 'Beer', priceMinor: '800', status: 'ACTIVE', ageRestricted: true }).expect(201)).body;
      const body = { fulfilmentMethod: 'PICKUP', dropoff: undefined, paymentMethod: 'CASH', items: [{ productId: beer.id, quantity: 1 }] };
      expect((await quote(customer, body).expect(400)).body.code).toBe('AGE_CONFIRMATION_REQUIRED');
      const q = (await quote(customer, { ...body, ageConfirmed: true }).expect(201)).body;
      const o = (await order(customer, q.id).expect(201)).body;
      expect(o.ageCheckRequired).toBe(true);
      for (const to of ['MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP']) await move(owner, o.id, { machine: 'FULFILMENT', to, as: 'MERCHANT' }).expect(200);
      await move(owner, o.id, { machine: 'PAYMENT', to: 'SUCCEEDED', as: 'MERCHANT' }).expect(200);
      await app.get(PrismaService).order.update({ where: { id: o.id }, data: { handoverVerifiedAt: new Date() } });
      expect((await move(owner, o.id, { machine: 'FULFILMENT', to: 'COLLECTED', as: 'MERCHANT' }).expect(409)).body.guard).toBe('ageCheckDone');
      const checked = (await http().post(`/v1/orders/${o.id}/age-check`).set(owner.auth).send({ result: 'PASSED', as: 'MERCHANT' }).expect(200)).body;
      expect(checked.ageChecked).toBe(true);
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'COLLECTED', as: 'MERCHANT' }).expect(200);
    });

    it('a store that lets orders expire several times in a row is auto-paused (§16.3)', async () => {
      const limit = (await app.get(RulesService).get('orders.missedOrdersAutoPause', { cityId: t.cityId })).value as number;
      const state = app.get(OrderStateService);
      for (let i = 0; i < limit; i += 1) {
        const q = (await quote(customer, { fulfilmentMethod: 'PICKUP', dropoff: undefined, paymentMethod: 'CASH' }).expect(201)).body;
        const o = (await order(customer, q.id).expect(201)).body;
        await state.transition(o.id, { machine: 'FULFILMENT', to: 'CANCELLED', actor: SYSTEM, reason: 'MERCHANT_ACCEPTANCE_TIMEOUT' });
      }
      const store = await app.get(PrismaService).store.findUniqueOrThrow({ where: { id: seeded.store.id } });
      expect(store.status).toBe('PAUSED');
      expect(store.autoPausedAt).not.toBeNull();
      await http().post(`/v1/partner/stores/${seeded.store.id}/status`).set(owner.auth).send({ status: 'OPEN' }).expect(201);
      expect((await app.get(PrismaService).store.findUniqueOrThrow({ where: { id: seeded.store.id } })).missedInARow).toBe(0);
    });

    it('merchant staff see their store orders; other merchants cannot', async () => {
      const list = await http().get(`/v1/partner/stores/${seeded.store.id}/orders`).set(owner.auth).expect(200);
      expect(list.body.items.length).toBeGreaterThan(0);
      expect(list.body.items.every((o: { fulfilmentStatus: string }) => o.fulfilmentStatus !== 'CREATED')).toBe(true);
      const stranger = await memberSession(app, [{ role: 'MERCHANT_OWNER', scopeType: 'MERCHANT', scopeId: '00000000-0000-4000-8000-000000000000' }]);
      await http().get(`/v1/partner/stores/${seeded.store.id}/orders`).set(stranger.auth).expect(403);
      const mine = await http().get('/v1/orders?limit=2').set(customer.auth).expect(200);
      expect(mine.body.items).toHaveLength(2);
      conforms(C.OrderList, mine.body);
      expect(mine.body.nextCursor).toBeTruthy();
      void DROP_PIN;
    });
  });
});
