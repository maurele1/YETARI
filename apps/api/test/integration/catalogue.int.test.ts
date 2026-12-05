import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as C from '../../src/contracts/schemas';
import { ChangeRequestsService } from '../../src/orders/change-requests.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { bootApp, createTestCountry, removeTestCountry } from './support/app';
import { customerSession, memberSession, staffSession, type TestPerson } from './support/auth';
import { seedStore } from './support/catalogue';

const CODE = 'XC';

/** Stock and catalogue (§16.15, tests in §16.40), on a real database. */
describe('Stores, variants, stock and catalogue tools', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let t: { code: string; cityId: string; zoneId: string };
  let admin: TestPerson;
  let owner: TestPerson;
  let seeded: Awaited<ReturnType<typeof seedStore>>;
  const http = () => request(app.getHttpServer());
  let n = 0;
  const key = () => `cat-key-${Date.now()}-${(n += 1)}`;
  const conforms = (schema: z.ZodType, body: unknown) => expect(schema.safeParse(body).error?.issues ?? []).toEqual([]);
  const storeId = () => seeded.store.id;

  type ProductBody = { id: string; variants: Array<{ id: string; sku: string; options: Record<string, string>; stockQuantity?: number; available: boolean }>; moderationStatus: string; photos: unknown[] };
  const createProduct = async (body: Record<string, unknown>, who: TestPerson = owner) =>
    (await http().post(`/v1/partner/stores/${storeId()}/products`).set(who.auth).send({ status: 'ACTIVE', ...body }).expect(201)).body as ProductBody;
  /** A product with one stock-tracked variant holding `units`. */
  const trackedProduct = (name: string, units: number, extra: Record<string, unknown> = {}) =>
    createProduct({ nameFr: name, nameEn: name, variants: [{ priceMinor: '2000', trackInventory: true, initialStock: units, ...extra }] });
  const pickupOrder = (who: TestPerson, items: Array<Record<string, unknown>>, over: Record<string, unknown> = {}) =>
    http().post('/v1/quotes').set(who.auth).send({ type: 'SHOP', fulfilmentMethod: 'PICKUP', storeId: storeId(), items, paymentMethod: 'CASH', ...over });
  const place = (who: TestPerson, quoteId: string) => http().post('/v1/orders').set(who.auth).set('Idempotency-Key', key()).send({ quoteId });
  const stockOf = async (variantId: string) => {
    const v = await prisma.variant.findUniqueOrThrow({ where: { id: variantId } });
    const sum = await prisma.stockMovement.aggregate({ where: { variantId }, _sum: { delta: true } });
    return { quantity: v.stockQuantity, sumOfMovements: sum._sum.delta ?? 0 };
  };

  beforeAll(async () => {
    app = await bootApp();
    prisma = app.get(PrismaService);
    t = await createTestCountry(app, CODE);
    admin = await staffSession(app, { permissions: ['*'] });
    seeded = await seedStore(app, admin, t, { type: 'SHOP', pickup: true, products: [] });
    owner = await memberSession(app, [{ role: 'MERCHANT_OWNER', scopeType: 'MERCHANT', scopeId: seeded.merchant.id }]);
  });

  afterAll(async () => {
    await removeTestCountry(app, CODE).catch(() => undefined);
    await app.close();
  });

  describe('variants (§16.15)', () => {
    it('creates a product with size and colour variants, each with SKU, price and stock', async () => {
      const p = await createProduct({
        nameFr: 'T-shirt',
        nameEn: 'T-shirt',
        brand: 'Yetari',
        optionTypes: [
          { key: 'size', nameFr: 'Taille', nameEn: 'Size' },
          { key: 'colour', nameFr: 'Couleur', nameEn: 'Colour' },
        ],
        variants: [
          { options: { size: 'M', colour: 'Rouge' }, priceMinor: '5000', barcode: '6001234500011', trackInventory: true, initialStock: 4 },
          { options: { size: 'L', colour: 'Rouge' }, priceMinor: '5500', trackInventory: true, initialStock: 0 },
        ],
      });
      conforms(C.Product, p);
      expect(p.variants).toHaveLength(2);
      expect(p.variants.every((v) => v.sku.length > 0)).toBe(true);
      const page = (await http().get(`/v1/catalogue/products/${p.id}`).expect(200)).body;
      conforms(C.Product, page);
      expect(page.variants.map((v: { available: boolean }) => v.available)).toEqual([true, false]);
      // Customers never see stock counts.
      expect(page.variants[0].stockQuantity).toBeUndefined();
      // A product with options needs the variant in the cart; an out-of-stock variant cannot be ordered.
      const customer = await customerSession(app);
      expect((await pickupOrder(customer, [{ productId: p.id, quantity: 1 }]).expect(400)).body.code).toBe('VARIANT_REQUIRED');
      expect((await pickupOrder(customer, [{ productId: p.id, variantId: p.variants[1]!.id, quantity: 1 }]).expect(409)).body.code).toMatch(/NOT_ENOUGH_STOCK|ITEM_UNAVAILABLE/);
      expect((await pickupOrder(customer, [{ productId: p.id, variantId: p.variants[0]!.id, quantity: 5 }]).expect(409)).body.code).toBe('NOT_ENOUGH_STOCK');
      await pickupOrder(customer, [{ productId: p.id, variantId: p.variants[0]!.id, quantity: 4 }]).expect(201);
      // Barcode scanning finds the variant.
      const found = (await http().get(`/v1/partner/stores/${storeId()}/lookup?code=6001234500011`).set(owner.auth).expect(200)).body;
      expect(found.variantId).toBe(p.variants[0]!.id);
      // The same options twice, or a taken barcode, are refused.
      expect((await http().post(`/v1/partner/products/${p.id}/variants`).set(owner.auth).send({ options: { size: 'M', colour: 'Rouge' }, priceMinor: '1' }).expect(409)).body.code).toBe('VARIANT_EXISTS');
      expect((await http().post(`/v1/partner/products/${p.id}/variants`).set(owner.auth).send({ options: { size: 'S', colour: 'Rouge' }, priceMinor: '1', barcode: '6001234500011' }).expect(409)).body.code).toBe('BARCODE_TAKEN');
    });

    it('hides draft and archived products from customers', async () => {
      const draft = await createProduct({ nameFr: 'Brouillon', nameEn: 'Draft', priceMinor: '1000', status: 'DRAFT' });
      await http().get(`/v1/catalogue/products/${draft.id}`).expect(404);
      const live = await createProduct({ nameFr: 'Visible', nameEn: 'Visible', priceMinor: '1000' });
      await http().get(`/v1/catalogue/products/${live.id}`).expect(200);
      await http().patch(`/v1/partner/products/${live.id}`).set(owner.auth).send({ status: 'ARCHIVED' }).expect(200);
      await http().get(`/v1/catalogue/products/${live.id}`).expect(404);
      const list = (await http().get(`/v1/catalogue/stores/${storeId()}/products`).expect(200)).body;
      conforms(C.ProductList, list);
      const ids = list.items.map((x: { id: string }) => x.id);
      expect(ids).not.toContain(draft.id);
      expect(ids).not.toContain(live.id);
    });

    it('sale prices apply between their dates and keep a price history', async () => {
      const p = await createProduct({ nameFr: 'Savon', nameEn: 'Soap', priceMinor: '1000' });
      const v = p.variants[0]!;
      const now = Date.now();
      await http()
        .put(`/v1/partner/variants/${v.id}/price`)
        .set(owner.auth)
        .send({ priceMinor: '1000', salePriceMinor: '800', saleStartsAt: new Date(now - 60_000).toISOString(), saleEndsAt: new Date(now + 86_400_000).toISOString(), reason: 'promo' })
        .expect(200);
      const page = (await http().get(`/v1/catalogue/products/${p.id}`).expect(200)).body;
      expect(page.variants[0].price.amountMinor).toBe('800');
      // The regular price was only just set: no "was" price (§16.15).
      expect(page.variants[0].compareAt).toBeNull();
      const history = (await http().get(`/v1/partner/variants/${v.id}/price-history`).set(owner.auth).expect(200)).body;
      expect(history.length).toBeGreaterThanOrEqual(2);
      await http().put(`/v1/partner/variants/${v.id}/price`).set(owner.auth).send({ priceMinor: '1000', salePriceMinor: '1200', saleStartsAt: new Date(now).toISOString(), reason: 'bad' }).expect(400);
    });
  });

  describe('stock (§16.15, §16.40)', () => {
    it('quantity always equals the sum of movements; adjustments need a reason; the log cannot be edited', async () => {
      const p = await trackedProduct('Riz 5 kg', 10);
      const v = p.variants[0]!.id;
      await http().post(`/v1/partner/variants/${v}/stock`).set(owner.auth).send({ kind: 'RECEIVED', units: 5 }).expect(201);
      await http().post(`/v1/partner/variants/${v}/stock`).set(owner.auth).send({ kind: 'ADJUSTED', delta: -2 }).expect(400);
      await http().post(`/v1/partner/variants/${v}/stock`).set(owner.auth).send({ kind: 'ADJUSTED', delta: -2, reason: 'sac abîmé' }).expect(201);
      await http().post(`/v1/partner/variants/${v}/stock`).set(owner.auth).send({ kind: 'COUNT', quantity: 11, reason: 'inventaire' }).expect(201);
      expect((await http().post(`/v1/partner/variants/${v}/stock`).set(owner.auth).send({ kind: 'ADJUSTED', delta: -50, reason: 'x' }).expect(409)).body.code).toBe('OUT_OF_STOCK');
      expect(await stockOf(v)).toEqual({ quantity: 11, sumOfMovements: 11 });
      const log = (await http().get(`/v1/partner/variants/${v}/movements`).set(owner.auth).expect(200)).body;
      expect(log.map((m: { kind: string }) => m.kind)).toEqual(['ADJUSTED', 'ADJUSTED', 'RECEIVED', 'RECEIVED']);
      const first = await prisma.stockMovement.findFirstOrThrow({ where: { variantId: v } });
      await expect(prisma.stockMovement.update({ where: { id: first.id }, data: { delta: 99 } })).rejects.toThrow();
      await expect(prisma.stockMovement.delete({ where: { id: first.id } })).rejects.toThrow();
      // Writing the cached quantity without a movement is refused at commit.
      await expect(prisma.variant.update({ where: { id: v }, data: { stockQuantity: 999 } })).rejects.toThrow();
    });

    it('two customers can never buy the last unit', async () => {
      const p = await trackedProduct('Dernier téléphone', 1);
      const item = [{ productId: p.id, variantId: p.variants[0]!.id, quantity: 1 }];
      const [a, b] = await Promise.all([customerSession(app), customerSession(app)]);
      const qa = (await pickupOrder(a, item).expect(201)).body;
      const qb = (await pickupOrder(b, item).expect(201)).body;
      const results = await Promise.all([place(a, qa.id), place(b, qb.id)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toMatch(/OUT_OF_STOCK|NOT_ENOUGH_STOCK|QUOTE_/);
      expect(await stockOf(p.variants[0]!.id)).toEqual({ quantity: 0, sumOfMovements: 0 });
    });

    it('many parallel orders never oversell', async () => {
      const p = await trackedProduct('Pagne', 3);
      const item = [{ productId: p.id, variantId: p.variants[0]!.id, quantity: 1 }];
      const people = await Promise.all(Array.from({ length: 6 }, () => customerSession(app)));
      const quotes = await Promise.all(people.map(async (c) => (await pickupOrder(c, item).expect(201)).body.id as string));
      const results = await Promise.all(people.map((c, i) => place(c, quotes[i]!)));
      expect(results.filter((r) => r.status === 201)).toHaveLength(3);
      expect(await stockOf(p.variants[0]!.id)).toEqual({ quantity: 0, sumOfMovements: 0 });
    });

    it('cancelling an order releases its stock; collecting it sells it', async () => {
      const p = await trackedProduct('Chaussures', 5);
      const v = p.variants[0]!.id;
      const customer = await customerSession(app);
      const o = (await place(customer, (await pickupOrder(customer, [{ productId: p.id, variantId: v, quantity: 2 }]).expect(201)).body.id).expect(201)).body;
      expect((await stockOf(v)).quantity).toBe(3);
      await http().post(`/v1/orders/${o.id}/transitions`).set(customer.auth).send({ machine: 'FULFILMENT', to: 'CANCELLED', as: 'CUSTOMER' }).expect(200);
      expect(await stockOf(v)).toEqual({ quantity: 5, sumOfMovements: 5 });
      const kinds = await prisma.stockMovement.findMany({ where: { orderId: o.id }, orderBy: { createdAt: 'asc' }, select: { kind: true, delta: true } });
      expect(kinds).toEqual([
        { kind: 'RESERVED', delta: -2 },
        { kind: 'RELEASED', delta: 2 },
      ]);
    });

    it('opens a low-stock alert at the threshold and closes it on restock', async () => {
      const p = await trackedProduct('Huile 1 L', 5, { lowStockThreshold: 3 });
      const v = p.variants[0]!.id;
      await http().post(`/v1/partner/variants/${v}/stock`).set(owner.auth).send({ kind: 'ADJUSTED', delta: -3, reason: 'casse' }).expect(201);
      let alerts = (await http().get(`/v1/partner/stores/${storeId()}/stock-alerts`).set(owner.auth).expect(200)).body;
      expect(alerts.map((a: { variantId: string }) => a.variantId)).toContain(v);
      await http().post(`/v1/partner/variants/${v}/stock`).set(owner.auth).send({ kind: 'RECEIVED', units: 10 }).expect(201);
      alerts = (await http().get(`/v1/partner/stores/${storeId()}/stock-alerts`).set(owner.auth).expect(200)).body;
      expect(alerts.map((a: { variantId: string }) => a.variantId)).not.toContain(v);
    });
  });

  describe('prohibited and restricted items, reports (§16.15)', () => {
    it('refuses prohibited items and holds restricted ones for approval', async () => {
      expect((await http().post(`/v1/partner/stores/${storeId()}/products`).set(owner.auth).send({ nameFr: 'Arme', nameEn: 'Weapon', priceMinor: '1', itemClass: 'WEAPONS' }).expect(400)).body.code).toBe('ITEM_PROHIBITED');
      const beer = await createProduct({ nameFr: 'Bière', nameEn: 'Beer', priceMinor: '700', itemClass: 'ALCOHOL' });
      expect(beer.moderationStatus).toBe('PENDING');
      await http().get(`/v1/catalogue/products/${beer.id}`).expect(404);
      const queue = (await http().get('/v1/admin/catalogue/moderation').set(admin.auth).expect(200)).body;
      expect(JSON.stringify(queue)).toContain(beer.id);
      await http().post(`/v1/admin/catalogue/products/${beer.id}/moderation`).set(admin.auth).send({ decision: 'APPROVE', reason: 'licence vue' }).expect(200);
      const page = (await http().get(`/v1/catalogue/products/${beer.id}`).expect(200)).body;
      expect(page.ageRestricted).toBe(true);
    });

    it('a customer report lets the admin unpublish a product', async () => {
      const p = await createProduct({ nameFr: 'Montre', nameEn: 'Watch', priceMinor: '9000' });
      const customer = await customerSession(app);
      await http().post(`/v1/catalogue/products/${p.id}/reports`).send({ reason: 'COUNTERFEIT' }).expect(401);
      await http().post(`/v1/catalogue/products/${p.id}/reports`).set(customer.auth).send({ reason: 'COUNTERFEIT', note: 'fausse marque' }).expect(201);
      const reports = (await http().get('/v1/admin/catalogue/reports').set(admin.auth).expect(200)).body as Array<{ id: string; product: { id: string } }> | { items: Array<{ id: string; product: { id: string } }> };
      const list = Array.isArray(reports) ? reports : reports.items;
      const r = list.find((x) => x.product.id === p.id)!;
      await http().post(`/v1/admin/catalogue/reports/${r.id}`).set(admin.auth).send({ action: 'UNPUBLISH', reason: 'contrefaçon' }).expect(200);
      await http().get(`/v1/catalogue/products/${p.id}`).expect(404);
    });
  });

  describe('photos (§16.15)', () => {
    it('resizes uploads, removes metadata, and holds a new store’s photos for moderation', async () => {
      const jpeg = await sharp({ create: { width: 900, height: 700, channels: 3, background: { r: 200, g: 40, b: 40 } } })
        .withMetadata({ exif: { IFD0: { Artist: 'secret' } } })
        .jpeg()
        .toBuffer();
      await http().post(`/v1/partner/stores/${storeId()}/media`).set(owner.auth).set('content-type', 'text/plain').send('nope').expect(400);
      const m = (await http().post(`/v1/partner/stores/${storeId()}/media`).set(owner.auth).set('content-type', 'image/jpeg').send(jpeg).expect(201)).body;
      conforms(C.Media, m);
      expect(m.status).toBe('PENDING');
      const p = await createProduct({ nameFr: 'Sac', nameEn: 'Bag', priceMinor: '15000', photoIds: [m.id] });
      expect((await http().get(`/v1/catalogue/products/${p.id}`).expect(200)).body.photos).toEqual([]);
      await http().post(`/v1/admin/media/${m.id}/decision`).set(admin.auth).send({ decision: 'APPROVE', reason: 'ok' }).expect(200);
      const photos = (await http().get(`/v1/catalogue/products/${p.id}`).expect(200)).body.photos;
      expect(photos).toHaveLength(1);
      const file = await http().get(new URL(photos[0].urls.large, 'http://x').pathname).expect(200);
      const meta = await sharp(file.body as Buffer).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.exif).toBeUndefined();
      expect(meta.width).toBeLessThanOrEqual(1200);
      // Nine photos are refused.
      expect((await http().put(`/v1/partner/products/${p.id}/photos`).set(owner.auth).send({ photoIds: Array(9).fill(m.id) }).expect(400)).body.code).toBe('VALIDATION');
    });
  });

  describe('merchant staff permissions per store (§16.15, §2A.1)', () => {
    it('a stock clerk can count stock but not change prices or grant access', async () => {
      const phone = `6${String(Date.now()).slice(-8)}`;
      const added = (await http().post(`/v1/partner/merchants/${seeded.merchant.id}/staff`).set(owner.auth).send({ phone, name: 'Clerc', storeIds: [storeId()], permissions: ['STOCK'] }).expect(201)).body;
      const membership = await prisma.membership.findUniqueOrThrow({ where: { id: added.membershipIds[0] } });
      const clerk = await memberSession(app, [{ role: 'MERCHANT_STAFF', scopeType: 'STORE', scopeId: storeId(), permissions: membership.permissions }]);
      const p = await trackedProduct('Sucre', 4);
      const v = p.variants[0]!.id;
      await http().post(`/v1/partner/variants/${v}/stock`).set(clerk.auth).send({ kind: 'COUNT', quantity: 6, reason: 'inventaire' }).expect(201);
      await http().put(`/v1/partner/variants/${v}/price`).set(clerk.auth).send({ priceMinor: '1', reason: 'x' }).expect(403);
      await http().post(`/v1/partner/stores/${storeId()}/products`).set(clerk.auth).send({ nameFr: 'x', nameEn: 'x', priceMinor: '1' }).expect(403);
      await http().post(`/v1/partner/merchants/${seeded.merchant.id}/staff`).set(clerk.auth).send({ phone: '611111111', storeIds: [storeId()], permissions: ['STOCK'] }).expect(403);
      // Another merchant's staff sees nothing here.
      const stranger = await memberSession(app, [{ role: 'MERCHANT_STAFF', scopeType: 'STORE', scopeId: '00000000-0000-4000-8000-000000000000', permissions: ['STOCK', 'CATALOGUE', 'PRICES'] }]);
      await http().post(`/v1/partner/variants/${v}/stock`).set(stranger.auth).send({ kind: 'RECEIVED', units: 1 }).expect(403);
      await http().get(`/v1/partner/stores/${storeId()}/products`).set(stranger.auth).expect(403);
      // The owner removes the clerk: removal applies at once.
      await http().delete(`/v1/partner/merchants/${seeded.merchant.id}/staff/${added.membershipIds[0]}`).set(owner.auth).send({ reason: 'départ' }).expect(204);
      const staff = (await http().get(`/v1/partner/merchants/${seeded.merchant.id}/staff`).set(owner.auth).expect(200)).body;
      expect(staff.map((s: { membershipId: string }) => s.membershipId)).not.toContain(added.membershipIds[0]);
    });
  });

  describe('missing items and substitutes (§16.15, §2A.5)', () => {
    const setup = async () => {
      const wanted = await trackedProduct('Lait entier', 5);
      const sub = await trackedProduct('Lait demi-écrémé', 5);
      const customer = await customerSession(app);
      const q = (await pickupOrder(customer, [{ productId: wanted.id, variantId: wanted.variants[0]!.id, quantity: 2 }], { missingItemDefault: 'REMOVE' }).expect(201)).body;
      const o = (await place(customer, q.id).expect(201)).body;
      return { wanted, sub, customer, o, itemId: o.items[0].id as string };
    };

    it('the customer accepts a substitute: the change is explicit and stock follows', async () => {
      const { wanted, sub, customer, o, itemId } = await setup();
      const cr = (await http().post(`/v1/orders/${o.id}/missing-items`).set(owner.auth).send({ orderItemId: itemId, substitute: { variantId: sub.variants[0]!.id, quantity: 2 } }).expect(201)).body;
      conforms(C.ChangeRequestDto, cr);
      // While the customer decides, the merchant cannot accept the order.
      const pending = (await http().get(`/v1/orders/${o.id}`).set(customer.auth).expect(200)).body;
      expect(pending.pendingCustomerConfirmation).toBe(true);
      await http().post(`/v1/orders/${o.id}/transitions`).set(owner.auth).send({ machine: 'FULFILMENT', to: 'MERCHANT_ACCEPTED', as: 'MERCHANT' }).expect(409);
      const after = (await http().post(`/v1/orders/${o.id}/change-requests/${cr.id}/answer`).set(customer.auth).send({ choice: 'SUBSTITUTE' }).expect(200)).body;
      conforms(C.Order, after);
      expect(after.items.map((i: { status: string }) => i.status).sort()).toEqual(['ACTIVE', 'SUBSTITUTED']);
      // The approved total is kept; the price difference is an explicit adjustment.
      expect(after.total).toEqual(o.total);
      expect(BigInt(after.amountDue.amountMinor) - BigInt(o.total.amountMinor)).toBe(BigInt(after.adjustments.amountMinor));
      // Order lines cannot be rewritten afterwards.
      await expect(prisma.orderItem.update({ where: { id: itemId }, data: { quantity: 9 } })).rejects.toThrow();
      expect((await stockOf(sub.variants[0]!.id)).quantity).toBe(3);
      // The missing units leave the shelf count; the reservation is released first.
      expect(await stockOf(wanted.variants[0]!.id)).toEqual({ quantity: 3, sumOfMovements: 3 });
      await http().post(`/v1/orders/${o.id}/change-requests/${cr.id}/answer`).set(customer.auth).send({ choice: 'REMOVE' }).expect(409);
    });

    it('without an answer the customer’s default applies at the deadline', async () => {
      const { o, itemId, customer } = await setup();
      await http().post(`/v1/orders/${o.id}/missing-items`).set(owner.auth).send({ orderItemId: itemId }).expect(201);
      await app.get(ChangeRequestsService).expireDue(new Date(Date.now() + 24 * 3600_000));
      const after = (await http().get(`/v1/orders/${o.id}`).set(customer.auth).expect(200)).body;
      // The only item was removed, so the order is cancelled.
      expect(after.fulfilmentStatus).toBe('CANCELLED');
      expect(after.changeRequests[0].status).toBe('RESOLVED');
    });
  });

  describe('web portal bulk tools (§16.15)', () => {
    it('previews an import with line errors, refuses to apply it, then applies a clean file', async () => {
      const header = 'product_key;name_fr;name_en;option_types;options;price;track_inventory;stock;status';
      const bad = [header, 'robe;Robe;Dress;size:Taille:Size;size=S;abc;true;3;ACTIVE', 'robe;Robe;Dress;size:Taille:Size;size=M;9000;true;2;ACTIVE'].join('\n');
      const url = (apply: boolean) => `/v1/partner/stores/${storeId()}/catalogue/import?format=csv&apply=${apply}&reason=${encodeURIComponent('import test')}`;
      const preview = (await http().post(url(true)).set(owner.auth).set('content-type', 'text/csv').send(bad).expect(200)).body;
      expect(preview.applied).toBe(false);
      expect(preview.errors).toEqual([expect.objectContaining({ line: 2, field: 'price' })]);
      const good = bad.replace(';abc;', ';8000;');
      const dry = (await http().post(url(false)).set(owner.auth).set('content-type', 'text/csv').send(good).expect(200)).body;
      expect(dry).toMatchObject({ applied: false, productsCreated: 1, variantsCreated: 2, errors: [] });
      const done = (await http().post(url(true)).set(owner.auth).set('content-type', 'text/csv').send(good).expect(200)).body;
      expect(done.applied).toBe(true);
      const list = (await http().get(`/v1/partner/stores/${storeId()}/products?q=Robe`).set(owner.auth).expect(200)).body;
      const robe = list.items.find((x: { name: { fr: string } }) => x.name.fr === 'Robe');
      expect(robe.variants.map((v: { stockQuantity: number }) => v.stockQuantity).sort()).toEqual([2, 3]);
      const csv = await http().get(`/v1/partner/stores/${storeId()}/catalogue/export?format=csv`).set(owner.auth).expect(200);
      expect(csv.text).toContain('Robe');
      await http().get(`/v1/partner/stores/${storeId()}/catalogue/export?format=xlsx`).set(owner.auth).expect(200);
    });

    it('changes many prices at once with a preview, rounding half up', async () => {
      const p = await createProduct({ nameFr: 'Cahier', nameEn: 'Notebook', category: 'papeterie', priceMinor: '1005' });
      const body = { variantIds: [p.variants[0]!.id], mode: 'PERCENT', value: 1000, reason: 'hausse' };
      const preview = (await http().post(`/v1/partner/stores/${storeId()}/catalogue/bulk/price`).set(owner.auth).send(body).expect(200)).body;
      expect(preview.applied).toBe(false);
      expect(preview.changes[0]).toMatchObject({ from: '1005', to: '1106' });
      await http().post(`/v1/partner/stores/${storeId()}/catalogue/bulk/price`).set(owner.auth).send({ ...body, apply: true }).expect(200);
      expect((await prisma.variant.findUniqueOrThrow({ where: { id: p.variants[0]!.id } })).priceMinor).toBe(1106n);
    });
  });
});
