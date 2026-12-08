import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as D from '../../src/contracts/delivery-schemas';
import { HandoverService } from '../../src/orders/handover.service';
import { MockOutbox } from '../../src/messaging/mock-outbox';
import { OrderStateService } from '../../src/orders/state/order-state.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RulesService } from '../../src/rules/rules.service';
import { bootApp, createTestCountry, removeTestCountry } from './support/app';
import { customerSession, memberSession, staffSession, type TestPerson } from './support/auth';
import { dropoff, openDeliveries, seedStore } from './support/catalogue';

const CODE = 'XD';
const SYSTEM = { type: 'SYSTEM' as const, id: null };

/**
 * Delivery interfaces (step 1.6): handover codes (§10.3), manual dispatch and
 * atomic accept (§9), rider jobs, proof photo (§16.9), tracking with the
 * rider's position time (§12.1), notifications (§12.5), search, favourites
 * and reorder (§16.9), live channels (§2A.2).
 */
describe('Delivery interfaces', () => {
  let app: INestApplication;
  let t: { code: string; cityId: string; zoneId: string };
  let admin: TestPerson;
  let customer: TestPerson;
  let owner: TestPerson;
  let dispatcher: TestPerson;
  let seeded: Awaited<ReturnType<typeof seedStore>>;
  const http = () => request(app.getHttpServer());
  let n = 0;
  const key = () => `dlv-key-${Date.now()}-${(n += 1)}`;
  const conforms = (schema: z.ZodType, body: unknown) => expect(schema.safeParse(body).error?.issues ?? []).toEqual([]);
  const chicken = () => seeded.products[0];
  const regular = () => chicken().modifierGroups[0].modifiers[0].id;

  async function placeOrder(over: Record<string, unknown> = {}, who: TestPerson = customer) {
    const q = (
      await http()
        .post('/v1/quotes')
        .set(who.auth)
        .send({ type: 'FOOD', fulfilmentMethod: 'DELIVERY', storeId: seeded.store.id, items: [{ productId: chicken().id, quantity: 1, modifierIds: [regular()] }], dropoff: dropoff(), paymentMethod: 'MTN_MOMO', ...over })
        .expect(201)
    ).body;
    const o = (await http().post('/v1/orders').set(who.auth).set('Idempotency-Key', key()).send({ quoteId: q.id }).expect(201)).body;
    if (o.paymentMethod !== 'CASH') {
      const state = app.get(OrderStateService);
      await state.transition(o.id, { machine: 'PAYMENT', to: 'PENDING', actor: SYSTEM });
      await state.transition(o.id, { machine: 'PAYMENT', to: 'SUCCEEDED', actor: SYSTEM, reason: 'provider verified' });
    }
    return o as { id: string; number: string };
  }
  const move = (who: TestPerson, id: string, body: Record<string, unknown>) => http().post(`/v1/orders/${id}/transitions`).set(who.auth).send(body);
  const codeOf = async (orderId: string, who: TestPerson = customer) => (await http().get(`/v1/orders/${orderId}/handover-code`).set(who.auth).expect(200)).body.code as string;
  const wrong = (code: string) => code.replace(/\d$/, (d) => String((Number(d) + 1) % 10));

  const approve = (riderId: string) => http().put(`/v1/admin/riders/${riderId}/approval`).set(admin.auth).send({ status: 'APPROVED', reason: 'Dossier complet (test)' }).expect(200);
  async function onlineRider(at: Date = new Date()) {
    const r = await memberSession(app, [{ role: 'RIDER', scopeType: 'CITY', scopeId: t.cityId }], 'rider');
    await approve(r.userId);
    await http().put('/v1/rider/availability').set(r.auth).send({ availability: 'ONLINE' }).expect(200);
    await http().post('/v1/rider/locations').set(r.auth).send({ points: [{ lat: 4.051, lng: 9.701, accuracyMeters: 12, at: at.toISOString() }] }).expect(200);
    return r;
  }
  const dispatch = (orderId: string, riderId: string) => http().post(`/v1/admin/orders/${orderId}/dispatch`).set(dispatcher.auth).send({ riderId, reason: 'Dispatch manuel (test)' });

  beforeAll(async () => {
    app = await bootApp();
    await app.listen(0, '127.0.0.1');
    t = await createTestCountry(app, CODE);
    await openDeliveries(app, CODE);
    admin = await staffSession(app, { permissions: ['*'] });
    dispatcher = await staffSession(app, { position: 'dispatcher', scopeType: 'CITY', scopeId: t.cityId });
    customer = await customerSession(app);
    seeded = await seedStore(app, admin, t);
    owner = await memberSession(app, [{ role: 'MERCHANT_OWNER', scopeType: 'MERCHANT', scopeId: seeded.merchant.id }]);
  });

  afterAll(async () => {
    await removeTestCountry(app, CODE).catch(() => undefined);
    await app.close();
  });

  describe('handover codes (§10.3)', () => {
    it('pickup: only the customer sees the code; wrong codes count; the right one completes the order once', async () => {
      const o = await placeOrder({ fulfilmentMethod: 'PICKUP', dropoff: undefined, paymentMethod: 'CASH' });
      const shown = (await http().get(`/v1/orders/${o.id}/handover-code`).set(customer.auth).expect(200)).body;
      conforms(D.HandoverCodeDto, shown);
      expect(shown).toMatchObject({ kind: 'PICKUP', used: false });
      expect(shown.code).toMatch(/^\d{4}$/);
      await http().get(`/v1/orders/${o.id}/handover-code`).set(owner.auth).expect(403);
      const stored = await app.get(PrismaService).handoverCode.findUniqueOrThrow({ where: { orderId: o.id } });
      expect(JSON.stringify(stored)).not.toContain(`"${shown.code}"`);

      await move(owner, o.id, { machine: 'FULFILMENT', to: 'MERCHANT_ACCEPTED', as: 'MERCHANT' }).expect(200);
      const preparing = (await move(owner, o.id, { machine: 'FULFILMENT', to: 'PREPARING', as: 'MERCHANT', prepMinutes: 25 }).expect(200)).body;
      expect(new Date(preparing.estimatedReadyAt).getTime()).toBeGreaterThan(Date.now() + 24 * 60_000);
      // Not ready yet: the counter cannot hand it over.
      expect((await http().post(`/v1/orders/${o.id}/handover`).set(owner.auth).send({ code: shown.code, as: 'MERCHANT' }).expect(400)).body.code).toBe('TRANSITION_NOT_ALLOWED');
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'READY_FOR_PICKUP', as: 'MERCHANT' }).expect(200);

      const bad = (await http().post(`/v1/orders/${o.id}/handover`).set(owner.auth).send({ code: wrong(shown.code), as: 'MERCHANT' }).expect(409)).body;
      expect(bad).toMatchObject({ code: 'HANDOVER_CODE_WRONG', attemptsLeft: 4 });
      // Right code, but cash not yet recorded: the handover is kept and the payment is what is missing.
      const first = (await http().post(`/v1/orders/${o.id}/handover`).set(owner.auth).send({ code: shown.code, as: 'MERCHANT' }).expect(200)).body;
      conforms(D.HandoverResultDto, first);
      expect(first).toMatchObject({ verified: true, pending: 'paymentSucceeded', order: { fulfilmentStatus: 'READY_FOR_PICKUP', handoverVerified: true } });
      await move(owner, o.id, { machine: 'PAYMENT', to: 'SUCCEEDED', as: 'MERCHANT' }).expect(200);
      expect((await move(owner, o.id, { machine: 'FULFILMENT', to: 'COLLECTED', as: 'MERCHANT' }).expect(200)).body.fulfilmentStatus).toBe('COLLECTED');
      // Single use.
      const again = await app.get(HandoverService).verify({ id: o.id, countryCode: CODE, fulfilmentStatus: 'COLLECTED' }, shown.code, { type: 'MERCHANT', id: owner.userId });
      expect(again).toEqual({ ok: false, code: 'HANDOVER_CODE_USED' });
      expect((await http().get(`/v1/orders/${o.id}/handover-code`).set(customer.auth).expect(200)).body.used).toBe(true);
    });

    it('locks after the maximum attempts, and an expired code is refused', async () => {
      const max = (await app.get(RulesService).get('security.handoverCode.maxAttempts', { countryCode: CODE })).value as number;
      const o = await placeOrder({ fulfilmentMethod: 'PICKUP', dropoff: undefined, paymentMethod: 'CASH' });
      const code = await codeOf(o.id);
      const handover = app.get(HandoverService);
      const ref = { id: o.id, countryCode: CODE, fulfilmentStatus: 'READY_FOR_PICKUP' as const };
      for (let i = 1; i < max; i++) expect(((await handover.verify(ref, wrong(code), { type: 'MERCHANT', id: owner.userId })) as { code?: string }).code).toBe('HANDOVER_CODE_WRONG');
      expect(await handover.verify(ref, wrong(code), { type: 'MERCHANT', id: owner.userId })).toEqual({ ok: false, code: 'HANDOVER_CODE_LOCKED' });
      // Even the right code is refused once locked: support must confirm the handover.
      expect(await handover.verify(ref, code, { type: 'MERCHANT', id: owner.userId })).toEqual({ ok: false, code: 'HANDOVER_CODE_LOCKED' });

      const o2 = await placeOrder({ fulfilmentMethod: 'PICKUP', dropoff: undefined, paymentMethod: 'CASH' });
      const code2 = await codeOf(o2.id);
      await app.get(PrismaService).handoverCode.update({ where: { orderId: o2.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect(await handover.verify({ ...ref, id: o2.id }, code2, { type: 'MERCHANT', id: owner.userId })).toEqual({ ok: false, code: 'HANDOVER_CODE_EXPIRED' });
    });
  });

  describe('dispatch, rider job and delivery (§9, §16.9)', () => {
    it('manual dispatch respects availability, the offer is atomic, and the rider delivers with the code', async () => {
      const o = await placeOrder();
      const offline = await memberSession(app, [{ role: 'RIDER', scopeType: 'CITY', scopeId: t.cityId }], 'rider');
      // Only APPROVED riders work (§16.5): not approved yet, they can neither be offered a job nor go online.
      expect((await dispatch(o.id, offline.userId).expect(409)).body.code).toBe('RIDER_NOT_APPROVED');
      expect((await http().put('/v1/rider/availability').set(offline.auth).send({ availability: 'ONLINE' }).expect(403)).body.code).toBe('RIDER_NOT_APPROVED');
      expect((await http().get('/v1/rider/status').set(offline.auth).expect(200)).body).toMatchObject({ approval: 'APPLIED', blockedBy: 'RIDER_NOT_APPROVED' });
      await approve(offline.userId);
      expect((await dispatch(o.id, offline.userId).expect(409)).body.code).toBe('RIDER_OFFLINE');
      const stale = await onlineRider(new Date(Date.now() - 60 * 60_000));
      expect((await dispatch(o.id, stale.userId).expect(409)).body.code).toBe('RIDER_LOCATION_STALE');
      const customerAsRider = await customerSession(app);
      expect((await dispatch(o.id, customerAsRider.userId).expect(409)).body.code).toBe('RIDER_NOT_ELIGIBLE');
      // A dispatcher without a reason is refused.
      await http().post(`/v1/admin/orders/${o.id}/dispatch`).set(dispatcher.auth).send({ riderId: stale.userId }).expect(400);

      const rider = await onlineRider();
      const row = (await dispatch(o.id, rider.userId).expect(201)).body;
      conforms(D.AdminOrderRow, row);
      expect(row).toMatchObject({ assignmentStatus: 'OFFERED', pendingOffer: { riderId: rider.userId } });

      const status = (await http().get('/v1/rider/status').set(rider.auth).expect(200)).body;
      conforms(D.RiderStatus, status);
      expect(status).toMatchObject({ availability: 'ONLINE', stale: false, activeJob: null });
      expect(status.offers).toHaveLength(1);
      const offerId = status.offers[0].id as string;
      // Rider-facing answers never include the code (§10.3).
      const code = await codeOf(o.id);
      expect(JSON.stringify(status)).not.toContain(`"${code}"`);

      // Someone else's offer looks missing; then the rider accepts.
      expect((await http().post(`/v1/rider/offers/${offerId}/accept`).set(stale.auth).expect(404)).body.code).toBe('OFFER_NOT_FOUND');
      const job = (await http().post(`/v1/rider/offers/${offerId}/accept`).set(rider.auth).expect(200)).body;
      conforms(D.RiderJob, job);
      expect(job).toMatchObject({ assignmentStatus: 'ASSIGNED', fulfilmentStatus: 'PLACED' });
      expect((await http().post(`/v1/rider/offers/${offerId}/accept`).set(rider.auth).expect(409)).body.code).toBe('OFFER_NOT_AVAILABLE');

      // One active delivery per rider (§9).
      const o2 = await placeOrder();
      expect((await dispatch(o2.id, rider.userId).expect(409)).body.code).toBe('RIDER_HAS_ACTIVE_JOB');

      await move(owner, o.id, { machine: 'FULFILMENT', to: 'MERCHANT_ACCEPTED', as: 'MERCHANT' }).expect(200);
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'PREPARING', as: 'MERCHANT' }).expect(200);
      expect((await http().post(`/v1/rider/jobs/${o.id}/pickup`).set(rider.auth).send({}).expect(409)).body.code).toBe('TRANSITION_NOT_ALLOWED');
      await move(owner, o.id, { machine: 'FULFILMENT', to: 'READY_FOR_PICKUP', as: 'MERCHANT' }).expect(200);
      const picked = (await http().post(`/v1/rider/jobs/${o.id}/pickup`).set(rider.auth).send({}).expect(200)).body;
      expect(picked.fulfilmentStatus).toBe('PICKED_UP');

      // Tracking: first name and the time of the last position, never the position itself.
      const tracking = (await http().get(`/v1/orders/${o.id}/tracking`).set(customer.auth).expect(200)).body;
      conforms(D.Tracking, tracking);
      expect(tracking).toMatchObject({ fulfilmentStatus: 'PICKED_UP', rider: { stale: false } });
      expect(tracking.rider.locationAt).not.toBeNull();

      // Proof photo required by the Rules center for this order type.
      await app.get(RulesService).change({ key: 'orders.proofPhotoRequired', scopeLevel: 'COUNTRY', scopeId: CODE, value: ['FOOD'], reason: 'test' }, { id: 'test' });
      expect((await http().post(`/v1/rider/jobs/${o.id}/deliver`).set(rider.auth).send({ code }).expect(409)).body.code).toBe('PROOF_PHOTO_REQUIRED');
      const photo = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#336699' } }).jpeg().toBuffer();
      const withPhoto = (await http().post(`/v1/rider/jobs/${o.id}/proof-photo`).set(rider.auth).set('content-type', 'image/jpeg').send(photo).expect(200)).body;
      expect(withPhoto.proofPhoto).toBe(true);
      const file = await http().get(`/v1/orders/${o.id}/proof-photo`).set(customer.auth).expect(200);
      expect(file.headers['content-type']).toBe('image/webp');
      await http().get(`/v1/orders/${o.id}/proof-photo`).set(stale.auth).expect(403);

      expect((await http().post(`/v1/rider/jobs/${o.id}/deliver`).set(rider.auth).send({ code: wrong(code) }).expect(409)).body.code).toBe('HANDOVER_CODE_WRONG');
      const done = (await http().post(`/v1/rider/jobs/${o.id}/deliver`).set(rider.auth).send({ code }).expect(200)).body;
      expect(done).toMatchObject({ verified: true, pending: null, order: { fulfilmentStatus: 'DELIVERED', handoverVerified: true, proofPhoto: true } });
      expect((await http().get('/v1/rider/status').set(rider.auth).expect(200)).body.activeJob).toBeNull();
      await app.get(RulesService).change({ key: 'orders.proofPhotoRequired', scopeLevel: 'COUNTRY', scopeId: CODE, value: null, reason: 'test' }, { id: 'test' });
    });

    it('a redispatch invalidates the earlier offer; an expired offer cannot be accepted', async () => {
      const o = await placeOrder();
      const a = await onlineRider();
      const b = await onlineRider();
      await dispatch(o.id, a.userId).expect(201);
      const offerA = (await http().get('/v1/rider/status').set(a.auth).expect(200)).body.offers[0].id as string;
      await dispatch(o.id, b.userId).expect(201);
      expect((await http().post(`/v1/rider/offers/${offerA}/accept`).set(a.auth).expect(409)).body.code).toBe('OFFER_NOT_AVAILABLE');
      expect((await app.get(PrismaService).dispatchOffer.findUniqueOrThrow({ where: { id: offerA } })).outcome).toBe('INVALIDATED');

      const offerB = (await http().get('/v1/rider/status').set(b.auth).expect(200)).body.offers[0].id as string;
      await app.get(PrismaService).dispatchOffer.update({ where: { id: offerB }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await http().post(`/v1/rider/offers/${offerB}/accept`).set(b.auth).expect(409)).body.code).toBe('OFFER_EXPIRED');
      const after = await app.get(PrismaService).order.findUniqueOrThrow({ where: { id: o.id } });
      expect(after.assignmentStatus).toBe('EXPIRED');
      expect((await app.get(PrismaService).dispatchOffer.findUniqueOrThrow({ where: { id: offerB } })).outcome).toBe('TIMEOUT');

      // Rejecting sends the order back to the manual queue.
      await dispatch(o.id, a.userId).expect(201);
      const again = (await http().get('/v1/rider/status').set(a.auth).expect(200)).body.offers[0].id as string;
      await http().post(`/v1/rider/offers/${again}/reject`).set(a.auth).expect(204);
      const list = (await http().get(`/v1/admin/live-orders?city=${t.cityId}&view=needsRider`).set(dispatcher.auth).expect(200)).body;
      conforms(D.AdminOrderList, list);
      expect(list.items.find((x: { id: string }) => x.id === o.id)).toMatchObject({ assignmentStatus: 'EXPIRED', pendingOffer: null });
    });

    it('two offers to one rider accepted at the same time: only one job is taken', async () => {
      const rider = await onlineRider();
      const [o1, o2] = [await placeOrder(), await placeOrder()];
      await dispatch(o1.id, rider.userId).expect(201);
      await dispatch(o2.id, rider.userId).expect(201);
      const offers = (await http().get('/v1/rider/status').set(rider.auth).expect(200)).body.offers as { id: string }[];
      expect(offers).toHaveLength(2);
      const results = await Promise.all(offers.map((f) => http().post(`/v1/rider/offers/${f.id}/accept`).set(rider.auth)));
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)?.body.code).toBe('RIDER_HAS_ACTIVE_JOB');
      expect(await app.get(PrismaService).order.count({ where: { assignedRiderId: rider.userId, assignmentStatus: 'ASSIGNED' } })).toBe(1);
    });

    it('operations see riders with their last position time and can take a job back with a reason', async () => {
      const rider = await onlineRider();
      const o = await placeOrder();
      await dispatch(o.id, rider.userId).expect(201);
      const offer = (await http().get('/v1/rider/status').set(rider.auth).expect(200)).body.offers[0].id as string;
      await http().post(`/v1/rider/offers/${offer}/accept`).set(rider.auth).expect(200);
      const riders = (await http().get(`/v1/admin/riders?city=${t.cityId}`).set(dispatcher.auth).expect(200)).body;
      for (const r of riders) conforms(D.AdminRider, r);
      const me = riders.find((r: { id: string }) => r.id === rider.userId);
      expect(me).toMatchObject({ availability: 'ONLINE', stale: false, activeOrder: { id: o.id } });
      expect(me.location).toEqual({ lat: 4.051, lng: 9.701 });
      // The dispatcher position may see phone numbers; a support agent may not see riders at all.
      expect(me.phone).not.toBeNull();
      const agent = await staffSession(app, { position: 'supportAgent', scopeType: 'CITY', scopeId: t.cityId });
      await http().get(`/v1/admin/riders?city=${t.cityId}`).set(agent.auth).expect(200);
      await http().post(`/v1/admin/orders/${o.id}/release`).set(agent.auth).send({ reason: 'test' }).expect(403);
      const released = (await http().post(`/v1/admin/orders/${o.id}/release`).set(dispatcher.auth).send({ reason: 'Livreur en panne' }).expect(200)).body;
      expect(released.assignmentStatus).toBe('RELEASED');
      expect((await http().get('/v1/rider/status').set(rider.auth).expect(200)).body.activeJob).toBeNull();
    });

    it('parcels: the recipient gets the code by SMS when the rider picks it up; push notifications follow the order', async () => {
      const outbox = app.get(MockOutbox);
      await http().put('/v1/me/push-devices').set(customer.auth).send({ token: 'ExponentPushToken[test-customer]', app: 'customer' }).expect(204);
      const parcel = { contentsCategory: 'DOCUMENTS', declaredValueMinor: '5000', insured: false, sizeClass: 'SMALL', compliesWithRules: true, payer: 'SENDER' };
      const recipient = '690001122';
      const o = await placeOrder({ type: 'PARCEL', storeId: undefined, items: [], pickup: dropoff({ location: { lat: 4.045, lng: 9.695 }, contactName: 'Expéditeur' }), dropoff: dropoff({ contactPhone: recipient }), parcel, paymentMethod: 'ORANGE_MONEY' });
      const rider = await onlineRider();
      await dispatch(o.id, rider.userId).expect(201);
      const offer = (await http().get('/v1/rider/status').set(rider.auth).expect(200)).body.offers[0].id as string;
      await http().post(`/v1/rider/offers/${offer}/accept`).set(rider.auth).expect(200);
      const sms = () => outbox.list().filter((m) => m.channel === 'SMS' && m.to.endsWith(recipient) && m.body.includes(o.number));
      expect(sms()).toHaveLength(0);
      await http().post(`/v1/rider/jobs/${o.id}/pickup`).set(rider.auth).send({}).expect(200);
      await expect.poll(() => sms().length).toBe(1);
      const code = await codeOf(o.id);
      expect(sms()[0]?.body).toContain(code);
      await http().post(`/v1/rider/jobs/${o.id}/deliver`).set(rider.auth).send({ code }).expect(200);
      await expect.poll(() => outbox.list('ExponentPushToken[test-customer]').map((m) => m.subject)).toContain('Livrée');
      expect(outbox.list('ExponentPushToken[test-customer]').map((m) => m.subject)).toContain('En route');
    });
  });

  describe('customer conveniences (§16.9)', () => {
    it('search is accent-insensitive across stores and items', async () => {
      await http().post(`/v1/admin/stores/${seeded.store.id}/products`).set(admin.auth).send({ nameFr: 'Crème brûlée', nameEn: 'Creme brulee', priceMinor: '1500', status: 'ACTIVE' }).expect(201);
      const r = (await http().get(`/v1/catalogue/search?city=${t.cityId}&q=creme`).expect(200)).body;
      conforms(D.SearchResult, r);
      expect(r.products.map((p: { name: { fr: string } }) => p.name.fr)).toContain('Crème brûlée');
      const stores = (await http().get(`/v1/catalogue/search?city=${t.cityId}&q=CHEZ test`).expect(200)).body;
      expect(stores.stores.map((s: { id: string }) => s.id)).toContain(seeded.store.id);
      expect((await http().get(`/v1/catalogue/search?city=${t.cityId}&q=%25`).expect(400)).body.code).toBe('VALIDATION');
    });

    it('favourites and reorder at current availability', async () => {
      const me = await customerSession(app);
      await http().put(`/v1/me/favourites/${seeded.store.id}`).set(me.auth).expect(200);
      const favs = (await http().get(`/v1/me/favourites?city=${t.cityId}`).set(me.auth).expect(200)).body;
      expect(favs.map((s: { id: string }) => s.id)).toEqual([seeded.store.id]);
      expect((await http().delete(`/v1/me/favourites/${seeded.store.id}`).set(me.auth).expect(200)).body.storeIds).toEqual([]);

      const o = await placeOrder({ items: [{ productId: chicken().id, quantity: 2, modifierIds: [regular()] }, { productId: seeded.products[1].id, quantity: 1 }] }, me);
      const again = (await http().get(`/v1/orders/${o.id}/reorder`).set(me.auth).expect(200)).body;
      conforms(D.Reorder, again);
      expect(again.items).toHaveLength(2);
      expect(again.items[0]).toMatchObject({ productId: chicken().id, quantity: 2, modifierIds: [regular()] });
      await http().patch(`/v1/admin/products/${seeded.products[1].id}`).set(admin.auth).send({ status: 'ARCHIVED' }).expect(200);
      const later = (await http().get(`/v1/orders/${o.id}/reorder`).set(me.auth).expect(200)).body;
      expect(later.items).toHaveLength(1);
      expect(later.unavailable.map((u: { name: { fr: string } }) => u.name.fr)).toEqual(['Jus de bissap']);
      await http().patch(`/v1/admin/products/${seeded.products[1].id}`).set(admin.auth).send({ status: 'ACTIVE' }).expect(200);
      await http().get(`/v1/orders/${o.id}/reorder`).set(customer.auth).expect(403);
    });
  });

  describe('parcel options (§16.44)', () => {
    it('lists declarable and prohibited contents from the Rules center, without signing in', async () => {
      const body = (await http().get(`/v1/parcels/options?country=${CODE}`).expect(200)).body;
      conforms(D.ParcelOptions, body);
      expect(body.contentCategories).toContain('DOCUMENTS');
      expect(body.prohibitedContents).toContain('WEAPONS');
      await http().get('/v1/parcels/options?country=cm').expect(400);
    });
  });

  describe('development payment simulation', () => {
    it('marks only the caller\'s own unpaid order as paid, through the payment state machine', async () => {
      const q = (await http().post('/v1/quotes').set(customer.auth).send({ type: 'FOOD', fulfilmentMethod: 'DELIVERY', storeId: seeded.store.id, items: [{ productId: chicken().id, quantity: 1, modifierIds: [regular()] }], dropoff: dropoff(), paymentMethod: 'MTN_MOMO' }).expect(201)).body;
      const o = (await http().post('/v1/orders').set(customer.auth).set('Idempotency-Key', key()).send({ quoteId: q.id }).expect(201)).body;
      expect(o.paymentStatus).toBe('UNPAID');
      const other = await customerSession(app);
      await http().post(`/v1/dev/orders/${o.id}/pay`).set(other.auth).expect(403);
      const paid = (await http().post(`/v1/dev/orders/${o.id}/pay`).set(customer.auth).expect(200)).body;
      expect(paid.paymentStatus).toBe('SUCCEEDED');
      const events = await app.get(PrismaService).orderEvent.findMany({ where: { orderId: o.id, machine: 'PAYMENT' }, orderBy: { createdAt: 'asc' } });
      expect(events.map((e) => e.toState)).toEqual(['PENDING', 'SUCCEEDED']);
      // Already paid: the state machine refuses a second success.
      await http().post(`/v1/dev/orders/${o.id}/pay`).set(customer.auth).expect(409);
    });
  });

  describe('live channels (§2A.2, §12.4)', () => {
    it('only people who may read an order can follow it; changes arrive as version hints', async () => {
      const { port } = app.getHttpServer().address() as AddressInfo;
      const connect = (token: string) => io(`http://127.0.0.1:${port}/live`, { transports: ['websocket'], auth: { token }, reconnection: false, forceNew: true });
      const ready = (s: Socket) => new Promise<void>((resolve, reject) => { s.once('ready', () => resolve()); s.once('auth_error', reject); s.once('connect_error', reject); });
      const o = await placeOrder();
      const other = await customerSession(app);
      const mine = connect(customer.token);
      const theirs = connect(other.token);
      const shop = connect(owner.token);
      try {
        await Promise.all([ready(mine), ready(theirs), ready(shop)]);
        const sub = (s: Socket, channel: string) => s.timeout(5000).emitWithAck('subscribe', { channel });
        expect(await sub(mine, `order:${o.id}`)).toEqual({ ok: true });
        expect(await sub(theirs, `order:${o.id}`)).toEqual({ ok: false, code: 'FORBIDDEN' });
        expect(await sub(shop, `store:${seeded.store.id}:orders`)).toEqual({ ok: true });
        expect(await sub(theirs, `store:${seeded.store.id}:orders`)).toEqual({ ok: false, code: 'FORBIDDEN' });
        expect(await sub(theirs, `cityorders:${t.cityId}`)).toEqual({ ok: false, code: 'FORBIDDEN' });
        const hint = new Promise<{ orderId: string; version: number; change: string }>((resolve) => mine.once('order.changed', resolve));
        const storeHint = new Promise<{ orderId: string }>((resolve) => shop.once('order.changed', resolve));
        const accepted = (await move(owner, o.id, { machine: 'FULFILMENT', to: 'MERCHANT_ACCEPTED', as: 'MERCHANT' }).expect(200)).body;
        expect(await hint).toEqual({ orderId: o.id, version: accepted.version, change: 'FULFILMENT:MERCHANT_ACCEPTED' });
        expect((await storeHint).orderId).toBe(o.id);
      } finally {
        for (const s of [mine, theirs, shop]) s.close();
      }
    });
  });
});
