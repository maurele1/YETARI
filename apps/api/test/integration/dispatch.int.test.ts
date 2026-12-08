import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as D from '../../src/contracts/delivery-schemas';
import { AutoDispatchService } from '../../src/delivery/auto-dispatch.service';
import { OrderStateService } from '../../src/orders/state/order-state.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RulesService } from '../../src/rules/rules.service';
import { bootApp, createTestCountry, removeTestCountry } from './support/app';
import { customerSession, memberSession, staffSession, type TestPerson } from './support/auth';
import { DROP_PIN, dropoff, openDeliveries, seedStore, STORE_PIN } from './support/catalogue';

const CODE = 'XH';
const SYSTEM = { type: 'SYSTEM' as const, id: null };
/** About 111 m of latitude per 0.001°: positions north of the store. */
const north = (meters: number) => ({ lat: STORE_PIN.lat + meters / 111_000, lng: STORE_PIN.lng });

/**
 * Dispatch and handover (step 1.7): automatic offers with eligibility,
 * radius expansion, quality scoring and recorded reasons (§9, §16.18), offer
 * expiry through BullMQ, the manual queue with an alert, one job per rider
 * (§2A.7), offer previews without the customer's pin, name or phone, exact
 * stops after accepting, route, arrival geofence and the customer's live
 * location (§16.23), calls only during active orders, logged (§16.6), and
 * handover codes that cannot be reused (§10.3).
 */
describe('Dispatch and handover', () => {
  let app: INestApplication;
  let t: { code: string; cityId: string; zoneId: string };
  let admin: TestPerson;
  let dispatcher: TestPerson;
  let customer: TestPerson;
  let owner: TestPerson;
  let seeded: Awaited<ReturnType<typeof seedStore>>;
  const http = () => request(app.getHttpServer());
  const prisma = () => app.get(PrismaService);
  const rules = () => app.get(RulesService);
  const auto = () => app.get(AutoDispatchService);
  const conforms = (schema: z.ZodType, body: unknown) => expect(schema.safeParse(body).error?.issues ?? []).toEqual([]);
  let n = 0;
  const key = () => `dsp-key-${Date.now()}-${(n += 1)}`;
  const setRule = (k: string, value: unknown) => rules().change({ key: k, scopeLevel: 'COUNTRY', scopeId: CODE, value, reason: 'test' }, { id: 'test' });

  async function waitFor<T>(what: string, read: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 8000): Promise<T> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const v = await read();
      if (ok(v)) return v;
      if (Date.now() > until) throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x))}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const pendingOffer = (orderId: string) => prisma().dispatchOffer.findFirst({ where: { orderId, outcome: 'PENDING' }, orderBy: { createdAt: 'desc' } });
  const order = (id: string) => prisma().order.findUniqueOrThrow({ where: { id } });

  /** A paid delivery order; `accept` lets the store accept it, which starts the automatic search. */
  async function placeOrder(opts: { accept?: boolean } = {}) {
    const q = (
      await http()
        .post('/v1/quotes')
        .set(customer.auth)
        .send({ type: 'FOOD', fulfilmentMethod: 'DELIVERY', storeId: seeded.store.id, items: [{ productId: seeded.products[0].id, quantity: 1, modifierIds: [seeded.products[0].modifierGroups[0].modifiers[0].id] }], dropoff: dropoff(), paymentMethod: 'MTN_MOMO' })
        .expect(201)
    ).body;
    const o = (await http().post('/v1/orders').set(customer.auth).set('Idempotency-Key', key()).send({ quoteId: q.id }).expect(201)).body as { id: string; number: string };
    const state = app.get(OrderStateService);
    await state.transition(o.id, { machine: 'PAYMENT', to: 'PENDING', actor: SYSTEM });
    await state.transition(o.id, { machine: 'PAYMENT', to: 'SUCCEEDED', actor: SYSTEM, reason: 'provider verified' });
    if (opts.accept) await http().post(`/v1/orders/${o.id}/transitions`).set(owner.auth).send({ machine: 'FULFILMENT', to: 'MERCHANT_ACCEPTED', as: 'MERCHANT' }).expect(200);
    return o;
  }

  async function rider(at: { lat: number; lng: number }, opts: { approve?: boolean; fixAt?: Date } = {}) {
    const r = await memberSession(app, [{ role: 'RIDER', scopeType: 'CITY', scopeId: t.cityId }], 'rider');
    if (opts.approve !== false) {
      await http().put(`/v1/admin/riders/${r.userId}/approval`).set(admin.auth).send({ status: 'APPROVED', reason: 'Dossier complet (test)' }).expect(200);
      await http().put('/v1/rider/availability').set(r.auth).send({ availability: 'ONLINE' }).expect(200);
    }
    await prisma().riderPresence.upsert({ where: { userId: r.userId }, create: { userId: r.userId, cityId: t.cityId }, update: {} });
    await http().post('/v1/rider/locations').set(r.auth).send({ points: [{ ...at, accuracyMeters: 10, at: (opts.fixAt ?? new Date()).toISOString() }] }).expect(200);
    return r;
  }
  const statusOf = async (r: TestPerson) => (await http().get('/v1/rider/status').set(r.auth).expect(200)).body;

  beforeAll(async () => {
    app = await bootApp();
    t = await createTestCountry(app, CODE, { autoDispatch: true });
    await openDeliveries(app, CODE);
    admin = await staffSession(app, { permissions: ['*'] });
    dispatcher = await staffSession(app, { position: 'dispatcher', scopeType: 'CITY', scopeId: t.cityId });
    customer = await customerSession(app);
    seeded = await seedStore(app, admin, t);
    owner = await memberSession(app, [{ role: 'MERCHANT_OWNER', scopeType: 'MERCHANT', scopeId: seeded.merchant.id }]);
    await setRule('dispatch.startRadiusMeters', 1000);
    await setRule('dispatch.radiusStepMeters', 1000);
    await setRule('dispatch.maxRadiusMeters', 4000);
  });

  // Riders of one test never receive the next test's jobs.
  afterEach(async () => {
    await prisma().riderPresence.updateMany({ where: { cityId: t.cityId }, data: { availability: 'OFFLINE' } });
  });

  afterAll(async () => {
    await removeTestCountry(app, CODE).catch(() => undefined);
    await app.close();
  });

  it('offers the job by itself within the smallest radius, records why, and shows no pin, name or phone before accepting', async () => {
    const a = await rider(north(1800));
    const b = await rider(north(3500));
    const o = await placeOrder({ accept: true });
    const offer = await waitFor('an automatic offer', () => pendingOffer(o.id), (f) => f !== null);
    expect(offer).toMatchObject({ riderId: a.userId, offeredBy: null, radiusMeters: 2000 });

    const offers = (await http().get(`/v1/admin/orders/${o.id}/offers`).set(dispatcher.auth).expect(200)).body;
    for (const f of offers) conforms(D.AdminOffer, f);
    expect(offers[0].scoring).toMatchObject({ reason: 'ONLY_CANDIDATE', radiusMeters: 2000, candidates: [{ riderId: a.userId, comparable: true, newPartner: true }] });
    const row = (await http().get(`/v1/admin/live-orders?city=${t.cityId}&view=all`).set(dispatcher.auth).expect(200)).body.items.find((x: { id: string }) => x.id === o.id);
    expect(row.pendingOffer).toMatchObject({ riderId: a.userId, automatic: true });

    // Before accepting (§16.23): areas, distances, earnings; never the pin, the name or the phone.
    const before = await statusOf(a);
    conforms(D.RiderStatus, before);
    expect(before.offers[0].preview).toMatchObject({ type: 'FOOD', dropoffArea: 'Centre', itemCount: 1 });
    expect(before.offers[0].preview.distanceToPickupMeters).toBeGreaterThan(1700);
    const raw = JSON.stringify(before);
    for (const secret of [String(DROP_PIN.lat), '612345678', 'Awa', 'portail bleu']) expect(raw).not.toContain(secret);
    expect((await statusOf(b)).offers).toHaveLength(0);

    // After accepting: exact stops and the route, still no phone number (§16.6).
    const job = (await http().post(`/v1/rider/offers/${offer?.id}/accept`).set(a.auth).expect(200)).body;
    conforms(D.RiderJob, job);
    expect(job.dropoff).toMatchObject({ location: DROP_PIN, landmark: 'Derrière la station, portail bleu', name: 'Awa', approximate: false });
    expect(job.pickup.location).toEqual(STORE_PIN);
    expect(job.route).toMatchObject({ fallback: expect.any(Boolean) });
    expect(job.route.distanceMeters).toBeGreaterThan(0);
    expect(job.canCall).toBe(true);
    expect(JSON.stringify(job)).not.toContain('612345678');
    expect(await prisma().contactAccessLog.count({ where: { orderId: o.id, viewerId: a.userId, kind: 'LOCATION' } })).toBe(2);

    // Numbers: only the customer sees theirs in the order; others call through the endpoint, logged.
    expect((await http().get(`/v1/orders/${o.id}`).set(owner.auth).expect(200)).body.dropoff.contactPhone).toBeNull();
    expect((await http().get(`/v1/orders/${o.id}`).set(customer.auth).expect(200)).body.dropoff.contactPhone).toContain('612345678');
    const call = (await http().post(`/v1/orders/${o.id}/call`).set(a.auth).send({ to: 'DROPOFF', as: 'RIDER' }).expect(200)).body;
    conforms(D.CallResult, call);
    expect(call).toMatchObject({ method: 'DIRECT' });
    expect(call.dial).toContain('612345678');
    expect((await http().post(`/v1/orders/${o.id}/call`).set(b.auth).send({ to: 'DROPOFF', as: 'RIDER' }).expect(403)).body.code).toBe('ACTOR_NOT_ALLOWED');
    expect((await http().post(`/v1/orders/${o.id}/call`).set(a.auth).send({ to: 'CUSTOMER', as: 'RIDER' }).expect(403)).body.code).toBe('CALL_NOT_ALLOWED');
    await http().post(`/v1/orders/${o.id}/call`).set(customer.auth).send({ to: 'RIDER', as: 'CUSTOMER' }).expect(200);
    expect(await prisma().contactAccessLog.count({ where: { orderId: o.id, kind: 'PHONE' } })).toBe(2);

    // The customer shares their live position; the rider sees it.
    await http().put(`/v1/orders/${o.id}/live-location`).set(customer.auth).send({ lat: 4.0565, lng: 9.7065, accuracyMeters: 8, at: new Date().toISOString() }).expect(200);
    await http().post(`/v1/orders/${o.id}/transitions`).set(owner.auth).send({ machine: 'FULFILMENT', to: 'PREPARING', as: 'MERCHANT' }).expect(200);
    await http().post(`/v1/orders/${o.id}/transitions`).set(owner.auth).send({ machine: 'FULFILMENT', to: 'READY_FOR_PICKUP', as: 'MERCHANT' }).expect(200);
    await http().post(`/v1/rider/jobs/${o.id}/pickup`).set(a.auth).send({}).expect(200);
    const sharing = (await http().get(`/v1/rider/jobs/${o.id}`).set(a.auth).expect(200)).body;
    expect(sharing.customerLive.location).toEqual({ lat: 4.0565, lng: 9.7065 });
    let tracking = (await http().get(`/v1/orders/${o.id}/tracking`).set(customer.auth).expect(200)).body;
    conforms(D.Tracking, tracking);
    expect(tracking).toMatchObject({ sharingLocation: true, arrivedAt: null, rider: { location: north(1800) } });

    // Arrival geofence: within the arrival radius of the drop-off pin.
    await http().post('/v1/rider/locations').set(a.auth).send({ points: [{ lat: DROP_PIN.lat + 0.0003, lng: DROP_PIN.lng, accuracyMeters: 10, at: new Date().toISOString() }] }).expect(200);
    tracking = (await http().get(`/v1/orders/${o.id}/tracking`).set(customer.auth).expect(200)).body;
    expect(tracking.arrivedAt).not.toBeNull();
    expect((await http().get(`/v1/rider/jobs/${o.id}`).set(a.auth).expect(200)).body.arrivedAtDropoffAt).not.toBeNull();

    // Handover: wrong code refused, right code delivers, the same code can never be used again (§10.3).
    const code = (await http().get(`/v1/orders/${o.id}/handover-code`).set(customer.auth).expect(200)).body.code as string;
    const wrong = code.replace(/\d$/, (d) => String((Number(d) + 1) % 10));
    expect((await http().post(`/v1/rider/jobs/${o.id}/deliver`).set(a.auth).send({ code: wrong }).expect(409)).body.code).toBe('HANDOVER_CODE_WRONG');
    await http().post(`/v1/rider/jobs/${o.id}/deliver`).set(a.auth).send({ code }).expect(200);
    expect((await http().post(`/v1/rider/jobs/${o.id}/deliver`).set(a.auth).send({ code }).expect(409)).body.code).toBe('TRANSITION_NOT_ALLOWED');
    expect((await http().post(`/v1/orders/${o.id}/handover`).set(a.auth).send({ code, as: 'RIDER' }).expect(409)).body.code).toBe('TRANSITION_NOT_ALLOWED');

    // After the job: sharing stopped; with no grace period, places and numbers are hidden again.
    expect((await http().get(`/v1/orders/${o.id}/tracking`).set(customer.auth).expect(200)).body.sharingLocation).toBe(false);
    await http().put(`/v1/orders/${o.id}/live-location`).set(customer.auth).send({ lat: 4.0565, lng: 9.7065, at: new Date().toISOString() }).expect(409);
    await setRule('privacy.phoneVisibilityGrace', 0);
    expect((await http().post(`/v1/orders/${o.id}/call`).set(a.auth).send({ to: 'DROPOFF', as: 'RIDER' }).expect(403)).body.code).toBe('CONTACT_NO_LONGER_AVAILABLE');
    const ended = (await http().get(`/v1/rider/jobs/${o.id}`).set(a.auth).expect(200)).body;
    expect(ended).toMatchObject({ pickup: null, dropoff: null, customerLive: null, route: null, canCall: false });
    await setRule('privacy.phoneVisibilityGrace', null);
  });

  it('skips stale, unapproved, expired-document and busy riders, then goes to the manual queue with an alert', async () => {
    await rider(north(300), { fixAt: new Date(Date.now() - 60 * 60_000) }); // stale position
    const unapproved = await rider(north(300), { approve: false });
    await prisma().riderPresence.update({ where: { userId: unapproved.userId }, data: { availability: 'ONLINE' } });
    const expired = await rider(north(300));
    await prisma().riderDocument.create({ data: { userId: expired.userId, kind: 'NATIONAL_ID', expiresAt: new Date(Date.now() - 1000) } });
    expect((await statusOf(expired)).blockedBy).toBe('RIDER_DOCUMENTS_EXPIRED');
    await rider(north(5500)); // beyond the maximum radius

    const o = await placeOrder({ accept: true });
    const queued = await waitFor('the manual queue', () => order(o.id), (x) => x.dispatchEscalatedAt !== null);
    expect(queued.assignmentStatus).toBe('UNASSIGNED');
    expect(await prisma().dispatchOffer.count({ where: { orderId: o.id } })).toBe(0);
    const row = (await http().get(`/v1/admin/live-orders?city=${t.cityId}&view=needsRider`).set(dispatcher.auth).expect(200)).body.items.find((x: { id: string }) => x.id === o.id);
    expect(row.needsRiderSince).not.toBeNull();

    // A rider who comes online within reach gets the next search's offer (here run at once instead of after the retry delay).
    const late = await rider(north(2600));
    expect(await auto().runRound(o.id)).toBe('OFFERED');
    expect(await pendingOffer(o.id)).toMatchObject({ riderId: late.userId, radiusMeters: 3000 });
    expect((await order(o.id)).dispatchEscalatedAt).toBeNull();
  });

  it('a refused or expired offer goes to the next rider; riders who go offline or are suspended lose theirs', async () => {
    const a = await rider(north(500));
    const b = await rider(north(1500));
    const o = await placeOrder({ accept: true });
    const first = await waitFor('offer to the nearest rider', () => pendingOffer(o.id), (f) => f !== null);
    expect(first?.riderId).toBe(a.userId);
    await http().post(`/v1/rider/offers/${first?.id}/reject`).set(a.auth).expect(204);
    const second = await waitFor('offer to the next rider', () => pendingOffer(o.id), (f) => f !== null && f.id !== first?.id);
    expect(second).toMatchObject({ riderId: b.userId, radiusMeters: 2000 });

    // The BullMQ expiry job times the offer out; with nobody left the order waits in the manual queue.
    await prisma().dispatchOffer.update({ where: { id: second?.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await auto().scheduleExpiry(second?.id as string, new Date(Date.now() - 1000));
    await waitFor('the offer to time out', () => prisma().dispatchOffer.findUniqueOrThrow({ where: { id: second?.id } }), (f) => f.outcome === 'TIMEOUT');
    await waitFor('the manual queue', () => order(o.id), (x) => x.assignmentStatus === 'UNASSIGNED' && x.dispatchEscalatedAt !== null);

    // Going offline hands a pending offer back at once.
    const c = await rider(north(800));
    expect(await auto().runRound(o.id)).toBe('OFFERED');
    const third = await pendingOffer(o.id);
    expect(third?.riderId).toBe(c.userId);
    await http().put('/v1/rider/availability').set(c.auth).send({ availability: 'OFFLINE' }).expect(200);
    expect((await prisma().dispatchOffer.findUniqueOrThrow({ where: { id: third?.id } })).outcome).toBe('INVALIDATED');

    // A suspended rider loses the offer, goes offline and cannot come back online.
    const d = await rider(north(900));
    expect(await auto().runRound(o.id)).toBe('OFFERED');
    const fourth = await pendingOffer(o.id);
    expect(fourth?.riderId).toBe(d.userId);
    await http().put(`/v1/admin/riders/${d.userId}/approval`).set(dispatcher.auth).send({ status: 'SUSPENDED', reason: 'test' }).expect(403);
    await http().put(`/v1/admin/riders/${d.userId}/approval`).set(admin.auth).send({ status: 'SUSPENDED', reason: 'Plainte grave en cours d’examen' }).expect(200);
    expect((await prisma().dispatchOffer.findUniqueOrThrow({ where: { id: fourth?.id } })).outcome).toBe('INVALIDATED');
    expect((await statusOf(d)).availability).toBe('OFFLINE');
    expect((await http().put('/v1/rider/availability').set(d.auth).send({ availability: 'ONLINE' }).expect(403)).body.code).toBe('RIDER_NOT_APPROVED');
    const riders = (await http().get(`/v1/admin/riders?city=${t.cityId}`).set(dispatcher.auth).expect(200)).body;
    expect(riders.find((r: { id: string }) => r.id === d.userId)).toMatchObject({ approval: 'SUSPENDED', availability: 'OFFLINE' });
  });

  it('two riders accepting the same order at the same moment: exactly one gets it', async () => {
    const a = await rider(north(400));
    const b = await rider(north(450));
    await prisma().riderPresence.updateMany({ where: { userId: { in: [a.userId, b.userId] } }, data: { availability: 'OFFLINE' } });
    const o = await placeOrder();
    // Both hold a pending offer for the same assignment version (as if two offers had been made at once).
    const offered = await app.get(OrderStateService).transition(o.id, { machine: 'ASSIGNMENT', to: 'OFFERED', actor: { type: 'SUPPORT', id: admin.userId }, reason: 'test' });
    const expiresAt = new Date(Date.now() + 60_000);
    const offers = await Promise.all([a, b].map((r) => prisma().dispatchOffer.create({ data: { orderId: o.id, riderId: r.userId, assignmentVersion: offered.assignmentVersion, expiresAt } })));
    const results = await Promise.all([a, b].map((r, i) => http().post(`/v1/rider/offers/${offers[i]?.id}/accept`).set(r.auth)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const after = await order(o.id);
    expect(after.assignmentStatus).toBe('ASSIGNED');
    expect([a.userId, b.userId]).toContain(after.assignedRiderId);
    expect(await prisma().dispatchOffer.count({ where: { orderId: o.id, outcome: 'ACCEPTED' } })).toBe(1);

    // The database itself refuses a second active job for the same rider (partial unique index).
    const other = await placeOrder();
    await expect(prisma().order.update({ where: { id: other.id }, data: { assignmentStatus: 'ASSIGNED', assignedRiderId: after.assignedRiderId } })).rejects.toThrow();
  });

  it('a store order is searched for only shortly before it is ready', async () => {
    const o = await placeOrder({ accept: true });
    await waitFor('the first search', () => order(o.id), (x) => x.dispatchAttemptAt !== null);
    await prisma().order.update({ where: { id: o.id }, data: { estimatedReadyAt: new Date(Date.now() + 60 * 60_000) } });
    await rider(north(300));
    expect(await auto().runRound(o.id)).toBe('LATER');
    expect(await pendingOffer(o.id)).toBeNull();
    await prisma().order.update({ where: { id: o.id }, data: { estimatedReadyAt: new Date(Date.now() + 5 * 60_000) } });
    expect(await auto().runRound(o.id)).toBe('OFFERED');
  });
});
