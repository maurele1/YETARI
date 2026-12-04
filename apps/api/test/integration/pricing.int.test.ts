import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MatrixService } from '../../src/pricing/matrix.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { bootApp, createTestCountry, removeTestCountry, square } from './support/app';
import { customerSession, staffSession, type TestPerson } from './support/auth';
import { DROP_PIN, dropoff, openDeliveries, STORE_PIN, seedStore } from './support/catalogue';

const CODE = 'XP';
const HOUR = 3600_000;

/** Pricing center (§16.38), neighbourhood matrix (§16.16) and admin map tools (§16.22), on a real database. */
describe('Pricing center, neighbourhood matrix and map tools', () => {
  let app: INestApplication;
  let t: { code: string; cityId: string; zoneId: string };
  let admin: TestPerson;
  let approver: TestPerson;
  let customer: TestPerson;
  let seeded: Awaited<ReturnType<typeof seedStore>>;
  const http = () => request(app.getHttpServer());
  let n = 0;

  const quoteBody = (over: Record<string, unknown> = {}) => ({
    type: 'FOOD',
    fulfilmentMethod: 'DELIVERY',
    storeId: seeded.store.id,
    items: [{ productId: seeded.products[1].id, quantity: 4 }],
    dropoff: dropoff(),
    paymentMethod: 'MTN_MOMO',
    ...over,
  });
  const quote = (over: Record<string, unknown> = {}) => http().post('/v1/quotes').set(customer.auth).send(quoteBody(over));
  const deliveryFee = (q: { lines: Array<{ kind: string; amount: { amountMinor: string } }> }) => BigInt(q.lines.find((l) => l.kind === 'DELIVERY_FEE')?.amount.amountMinor ?? 'NaN');
  const change = (who: TestPerson, key: string, body: Record<string, unknown>) => http().post(`/v1/admin/pricing/types/${key}/changes`).set(who.auth).send({ reason: 'test', ...body });
  const resolved = async (key: string, level: string, scopeId: string, at?: Date, service = 'FOOD') =>
    (await http().get(`/v1/admin/pricing/types/${key}`).query({ level, scopeId, service, ...(at ? { at: at.toISOString() } : {}) }).set(admin.auth).expect(200)).body.resolved;
  const distance = (over: Record<string, unknown> = {}) => ({ baseMinor: '500', perKmMinor: '150', minimumMinor: '500', maximumMinor: null, bands: null, ...over });

  beforeAll(async () => {
    app = await bootApp();
    t = await createTestCountry(app, CODE);
    admin = await staffSession(app, { permissions: ['*'], name: 'Admin' });
    approver = await staffSession(app, { permissions: ['*'], name: 'Approver' });
    customer = await customerSession(app);
    seeded = await seedStore(app, admin, t);
    await openDeliveries(app, CODE);
  });

  afterAll(async () => {
    await removeTestCountry(app, CODE).catch(() => undefined);
    await app.close();
  });

  describe('price versions (§16.38)', () => {
    it('a small change applies at once, is recorded on new quotes and never changes an existing quote', async () => {
      const before = (await quote().expect(201)).body;
      const r = (await change(admin, 'delivery.distanceFee', { scopeLevel: 'COUNTRY', scopeId: CODE, value: distance({ baseMinor: '550' }) }).expect(201)).body;
      expect(r).toMatchObject({ status: 'APPROVED', needsApproval: false, version: 1 });
      const after = (await quote().expect(201)).body;
      expect(deliveryFee(after) - deliveryFee(before)).toBe(50n);
      const saved = await app.get(PrismaService).quote.findUniqueOrThrow({ where: { id: after.id } });
      expect((saved.pricing as { prices: Record<string, unknown> }).prices['delivery.distanceFee']).toMatchObject({ kind: 'override', changeId: r.id, level: 'COUNTRY' });
      // The earlier quote keeps its price: never retroactive.
      const o = (await http().post('/v1/orders').set(customer.auth).set('Idempotency-Key', `pricing-${(n += 1)}-${Date.now()}`).send({ quoteId: before.id }).expect(201)).body;
      expect(o.total).toEqual(before.total);
    });

    it('a large change waits for a different person to approve it', async () => {
      const r = (await change(admin, 'delivery.distanceFee', { scopeLevel: 'COUNTRY', scopeId: CODE, value: distance({ baseMinor: '2000' }) }).expect(201)).body;
      expect(r).toMatchObject({ status: 'PENDING_APPROVAL', needsApproval: true });
      expect((await change(admin, 'delivery.distanceFee', { scopeLevel: 'COUNTRY', scopeId: CODE, value: distance({ baseMinor: '560' }) }).expect(409)).body.code).toBe('PRICE_CHANGE_PENDING');
      const pending = (await http().get('/v1/admin/pricing/pending').set(approver.auth).expect(200)).body;
      expect(pending.prices.map((c: { id: string }) => c.id)).toContain(r.id);
      const feeBefore = deliveryFee((await quote().expect(201)).body);
      expect((await http().post(`/v1/admin/pricing/changes/${r.id}/approve`).set(admin.auth).send({ reason: 'ok' }).expect(403)).body.code).toBe('SECOND_PERSON_REQUIRED');
      await http().post(`/v1/admin/pricing/changes/${r.id}/approve`).set(approver.auth).send({ reason: 'vu' }).expect(201);
      expect(deliveryFee((await quote().expect(201)).body) - feeBefore).toBe(1450n);
    });

    it('rolls back to an earlier version as a new, audited version', async () => {
      const history = (await http().get('/v1/admin/pricing/types/delivery.distanceFee').query({ level: 'COUNTRY', scopeId: CODE }).set(admin.auth).expect(200)).body.history;
      const v1 = history.find((c: { version: number; scopeId: string }) => c.scopeId === CODE && c.version === 1);
      const restored = (await http().post(`/v1/admin/pricing/changes/${v1.id}/rollback`).set(admin.auth).send({ reason: 'trop cher' }).expect(201)).body;
      expect(restored).toMatchObject({ version: 3, rollbackOfId: v1.id, status: 'APPROVED' });
      expect((await resolved('delivery.distanceFee', 'COUNTRY', CODE)).value.baseMinor).toBe('550');
      const audit = await app.get(PrismaService).adminAuditLog.findMany({ where: { targetType: 'price', targetId: { startsWith: 'delivery.distanceFee|COUNTRY|XP|' } } });
      expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['price.changed', 'price.change_requested', 'price.change_approved', 'price.rolled_back']));
    });

    it('commissions always need a second approver', async () => {
      const r = (await change(admin, 'commission.merchant', { scopeLevel: 'MERCHANT', scopeId: seeded.merchant.id, value: { percentBps: 1_500, fixedMinor: '10' } }).expect(201)).body;
      expect(r.needsApproval).toBe(true);
      await http().post(`/v1/admin/pricing/changes/${r.id}/reject`).set(approver.auth).send({ reason: 'non' }).expect(201);
    });

    it('values outside the safe range need an explicit confirmation; hard limits refuse', async () => {
      const value = distance({ baseMinor: '6000' });
      expect((await change(admin, 'delivery.distanceFee', { scopeLevel: 'CITY', scopeId: t.cityId, value }).expect(400)).body).toMatchObject({ code: 'PRICE_OUTSIDE_GUARD' });
      const r = (await change(admin, 'delivery.distanceFee', { scopeLevel: 'CITY', scopeId: t.cityId, value, confirmGuard: true }).expect(201)).body;
      expect(r.guardOverride).toBe(true);
      await http().post(`/v1/admin/pricing/changes/${r.id}/reject`).set(approver.auth).send({ reason: 'faute de frappe' }).expect(201);
      expect((await change(admin, 'delivery.distanceFee', { scopeLevel: 'CITY', scopeId: t.cityId, value: distance({ baseMinor: '-1' }) }).expect(400)).body.code).toBeTruthy();
      expect((await change(admin, 'commission.merchant', { scopeLevel: 'ZONE', scopeId: t.zoneId, value: { percentBps: 1_000, fixedMinor: '0' } }).expect(400)).body.code).toBe('SCOPE_NOT_ALLOWED');
    });

    it('scheduled changes, end dates and time windows apply only in their time', async () => {
      const now = Date.now();
      await change(admin, 'delivery.smallOrder', { scopeLevel: 'CITY', scopeId: t.cityId, value: { thresholdMinor: '2000', feeMinor: '310' }, effectiveFrom: new Date(now + HOUR).toISOString() }).expect(201);
      expect((await resolved('delivery.smallOrder', 'CITY', t.cityId)).source.kind).toBe('default');
      expect((await resolved('delivery.smallOrder', 'CITY', t.cityId, new Date(now + 2 * HOUR))).value.feeMinor).toBe('310');

      await change(admin, 'delivery.sizeSupplement', { scopeLevel: 'CITY', scopeId: t.cityId, value: { MEDIUM: '0', LARGE: '525', BULKY: '1500' }, effectiveTo: new Date(now + HOUR).toISOString() }).expect(201);
      expect((await resolved('delivery.sizeSupplement', 'CITY', t.cityId, new Date(now + HOUR / 2))).value.LARGE).toBe('525');
      expect((await resolved('delivery.sizeSupplement', 'CITY', t.cityId, new Date(now + 2 * HOUR))).source.kind).toBe('default');

      // 10:00–11:00 Douala time (UTC+1) every day.
      const window = { days: [1, 2, 3, 4, 5, 6, 7], start: '10:00', end: '11:00' };
      await change(admin, 'delivery.distanceFee', { scopeLevel: 'ZONE', scopeId: t.zoneId, value: distance({ baseMinor: '560' }), timeWindow: window }).expect(201);
      const day = new Date(now + 24 * HOUR).toISOString().slice(0, 10);
      expect((await resolved('delivery.distanceFee', 'ZONE', t.zoneId, new Date(`${day}T09:30:00Z`))).value.baseMinor).toBe('560');
      expect((await resolved('delivery.distanceFee', 'ZONE', t.zoneId, new Date(`${day}T11:30:00Z`))).value.baseMinor).toBe('550');
    });

    it('the simulator compares quotes before and after without saving anything', async () => {
      const prisma = app.get(PrismaService);
      const count = await prisma.priceChange.count();
      const r = (
        await http()
          .post('/v1/admin/pricing/simulate')
          .set(admin.auth)
          .send({
            priceType: 'delivery.distanceFee',
            change: { scopeLevel: 'COUNTRY', scopeId: CODE, value: distance({ baseMinor: '1050' }) },
            samples: [{ pickup: STORE_PIN, dropoff: DROP_PIN, service: 'FOOD', subtotalMinor: '5000', at: new Date(Date.now() + 24 * HOUR).toISOString().slice(0, 10) + 'T15:00:00Z' }],
          })
          .expect(201)
      ).body;
      const [s] = r.results;
      expect(BigInt(s.after.total.amountMinor) - BigInt(s.before.total.amountMinor)).toBe(500n);
      expect(r.affected.stores).toBeGreaterThanOrEqual(1);
      expect(await prisma.priceChange.count()).toBe(count);
    });

    it('only staff with pricing rights in the scope can see or change prices', async () => {
      const outsider = await staffSession(app, { permissions: ['pricing.VIEW', 'pricing.EDIT'], scopeType: 'COUNTRY', scopeId: 'CM' });
      await http().get('/v1/admin/pricing/types/delivery.distanceFee').query({ level: 'COUNTRY', scopeId: CODE }).set(outsider.auth).expect(403);
      await change(outsider, 'delivery.distanceFee', { scopeLevel: 'CITY', scopeId: t.cityId, value: distance() }).expect(403);
      const viewer = await staffSession(app, { permissions: ['pricing.VIEW'], scopeType: 'COUNTRY', scopeId: CODE });
      const detail = (await http().get('/v1/admin/pricing/types/delivery.distanceFee').query({ level: 'COUNTRY', scopeId: CODE }).set(viewer.auth).expect(200)).body;
      expect(detail).toMatchObject({ canEdit: false, canApprove: false });
      await change(viewer, 'delivery.distanceFee', { scopeLevel: 'CITY', scopeId: t.cityId, value: distance() }).expect(403);
      await http().get('/v1/admin/pricing/registry').set(customer.auth).expect(403);
    });
  });

  describe('map tools (§16.22) and neighbourhood matrix (§16.16)', () => {
    let south: { id: string };
    let north: { id: string };

    it('draws neighbourhoods, refuses broken shapes and exports/imports GeoJSON', async () => {
      const zone = (slug: string, area: unknown) => http().post(`/v1/admin/geo/cities/${t.cityId}/zones`).set(admin.auth).send({ slug, nameFr: slug, nameEn: slug, kind: 'NEIGHBOURHOOD', enabled: true, area, reason: 'test' });
      const bowtie = { type: 'Polygon', coordinates: [[[9.7, 4.05], [9.71, 4.06], [9.71, 4.05], [9.7, 4.06], [9.7, 4.05]]] };
      expect((await zone('broken', bowtie).expect(400)).body.code).toBe('ZONE_GEOMETRY_INVALID');
      south = (await zone('sud', square(STORE_PIN.lng, STORE_PIN.lat, 0.002)).expect(201)).body;
      north = (await zone('nord', square(DROP_PIN.lng, DROP_PIN.lat, 0.002)).expect(201)).body;
      expect((await zone('sud', square(9.7, 4.05, 0.001)).expect(409)).body.code).toBe('ZONE_SLUG_TAKEN');

      const fc = (await http().get(`/v1/admin/geo/cities/${t.cityId}/zones/geojson`).set(admin.auth).expect(200)).body;
      expect(fc.features.map((f: { properties: { slug: string } }) => f.properties.slug)).toEqual(expect.arrayContaining(['centre', 'sud', 'nord']));
      const extra = { type: 'Feature', properties: { slug: 'est', kind: 'NEIGHBOURHOOD' }, geometry: square(9.708, 4.044, 0.001) };
      const bad = { type: 'Feature', properties: { slug: 'ouest' }, geometry: bowtie };
      await http().post(`/v1/admin/geo/cities/${t.cityId}/zones/geojson`).set(admin.auth).send({ featureCollection: { type: 'FeatureCollection', features: [extra, bad] }, reason: 'import' }).expect(400);
      expect(await app.get(PrismaService).zone.count({ where: { cityId: t.cityId, slug: 'est' } })).toBe(0);
      const ok = (await http().post(`/v1/admin/geo/cities/${t.cityId}/zones/geojson`).set(admin.auth).send({ featureCollection: { type: 'FeatureCollection', features: [extra] }, reason: 'import' }).expect(201)).body;
      expect(ok).toMatchObject({ created: 1, updated: 0 });
    });

    it('prices zone to zone from the matrix, with the reverse price as a fallback', async () => {
      const m = (await change(admin, 'delivery.mode', { scopeLevel: 'CITY', scopeId: t.cityId, service: 'FOOD', value: { mode: 'ZONE_TO_ZONE' } }).expect(201)).body;
      expect(m.needsApproval).toBe(true);
      await http().post(`/v1/admin/pricing/changes/${m.id}/approve`).set(approver.auth).send({ reason: 'pilote' }).expect(201);
      expect((await quote().expect(400)).body.code).toBe('NO_NEIGHBOURHOOD_PRICE');

      const saved = (await http().put(`/v1/admin/pricing/matrix/${t.cityId}/FOOD`).set(admin.auth).send({ cells: [{ originZoneId: south.id, destinationZoneId: north.id, amountMinor: '900' }], reason: 'grille v1' }).expect(200)).body;
      expect(saved).toMatchObject({ version: 1, status: 'APPROVED' });
      const q = (await quote().expect(201)).body;
      expect(deliveryFee(q)).toBe(900n);
      const stored = await app.get(PrismaService).quote.findUniqueOrThrow({ where: { id: q.id } });
      expect((stored.pricing as { matrix: unknown }).matrix).toMatchObject({ versionId: saved.id, version: 1, direction: 'EXACT' });
      expect(await app.get(MatrixService).lookup(t.cityId, 'FOOD', north.id, south.id)).toMatchObject({ amountMinor: 900n, direction: 'REVERSE' });
      const grid = (await http().get(`/v1/admin/pricing/matrix/${t.cityId}/FOOD`).set(admin.auth).expect(200)).body;
      expect(grid.current.cells).toHaveLength(1);
      expect(grid.missing).toEqual(expect.arrayContaining([{ originZoneId: south.id, destinationZoneId: south.id }]));
      expect(grid).toMatchObject({ canEdit: true, canApprove: true });
    });

    it('exports and imports the matrix as CSV with a preview; big changes wait for approval', async () => {
      const csv = (await http().get(`/v1/admin/pricing/matrix/${t.cityId}/FOOD/export`).set(admin.auth).expect(200)).text;
      expect(csv).toBe('origin,destination,amountMinor\nsud,nord,900\n');
      const bad = 'origin,destination,amountMinor\nnord,sud,950\nnulle-part,sud,100\n';
      const preview = (await http().post(`/v1/admin/pricing/matrix/${t.cityId}/FOOD/import/preview`).set(admin.auth).send({ csv: bad, mode: 'MERGE' }).expect(201)).body;
      expect(preview).toMatchObject({ errors: 1, cellCount: 2 });
      expect(preview.rows[1]).toMatchObject({ line: 3, error: 'MATRIX_UNKNOWN_ORIGIN' });
      expect((await http().post(`/v1/admin/pricing/matrix/${t.cityId}/FOOD/import`).set(admin.auth).send({ csv: bad, mode: 'MERGE', reason: 'import' }).expect(201)).body.saved).toBe(false);

      const merged = (await http().post(`/v1/admin/pricing/matrix/${t.cityId}/FOOD/import`).set(admin.auth).send({ csv: 'nord,sud,950\n', mode: 'MERGE', reason: 'retour' }).expect(201)).body;
      expect(merged).toMatchObject({ saved: true, version: { version: 2, status: 'APPROVED' } });
      expect((await http().get(`/v1/admin/pricing/matrix/${t.cityId}/FOOD/export`).set(admin.auth).expect(200)).text).toBe('origin,destination,amountMinor\nnord,sud,950\nsud,nord,900\n');

      const big = (await http().post(`/v1/admin/pricing/matrix/${t.cityId}/FOOD/import`).set(admin.auth).send({ csv: 'sud,nord,2000\n', mode: 'MERGE', reason: 'hausse' }).expect(201)).body;
      expect(big.version).toMatchObject({ status: 'PENDING_APPROVAL', needsApproval: true });
      expect(deliveryFee((await quote().expect(201)).body)).toBe(900n);
      await http().post(`/v1/admin/pricing/matrix-versions/${big.version.id}/approve`).set(admin.auth).send({ reason: 'moi' }).expect(403);
      await http().post(`/v1/admin/pricing/matrix-versions/${big.version.id}/approve`).set(approver.auth).send({ reason: 'ok' }).expect(201);
      expect(deliveryFee((await quote().expect(201)).body)).toBe(2000n);

      const v1 = (await http().get(`/v1/admin/pricing/matrix/${t.cityId}/FOOD`).set(admin.auth).expect(200)).body.history.find((h: { version: number }) => h.version === 1);
      const back = (await http().post(`/v1/admin/pricing/matrix-versions/${v1.id}/rollback`).set(admin.auth).send({ reason: 'retour v1' }).expect(201)).body;
      expect(back).toMatchObject({ status: 'APPROVED', rollbackOfId: v1.id, version: 4 });
      expect(deliveryFee((await quote().expect(201)).body)).toBe(900n);
    });
  });
});
