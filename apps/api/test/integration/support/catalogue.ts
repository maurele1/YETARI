import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { CatalogueService } from '../../../src/catalogue/catalogue.service';
import { RulesService } from '../../../src/rules/rules.service';
import type { TestPerson } from './auth';

export const STORE_PIN = { lat: 4.05, lng: 9.7 };
export const DROP_PIN = { lat: 4.056, lng: 9.706 };
export const OUTSIDE_PIN = { lat: 4.3, lng: 9.95 };

/** Every day, all day (one-minute gap at 23:59 local). */
export const ALWAYS_OPEN = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, opens: '00:00', closes: '23:59' }));

export const dropoff = (over: Record<string, unknown> = {}) => ({
  location: DROP_PIN,
  pinSource: 'MANUAL',
  landmark: 'Derrière la station, portail bleu',
  quartier: 'Centre',
  contactName: 'Awa',
  contactPhone: '612345678',
  ...over,
});

/** Lets deliveries be quoted in a test country: no rider minimum (riders arrive in steps 1.7/1.9). */
export async function openDeliveries(app: INestApplication, countryCode: string) {
  const rules = app.get(RulesService);
  for (const key of ['services.readiness.minApprovedPartners', 'services.readiness.minOnlinePartners']) {
    await rules.change({ key, scopeLevel: 'COUNTRY', scopeId: countryCode, value: 0, reason: 'test: no riders yet' }, { id: 'test' });
  }
}

/** An approved merchant with one open store and products, created through the admin API. */
export async function seedStore(
  app: INestApplication,
  admin: TestPerson,
  t: { code: string; cityId: string },
  opts: { type?: 'RESTAURANT' | 'GROCERY' | 'SHOP'; approve?: boolean; pickup?: boolean; minimumOrderMinor?: string; products?: Array<Record<string, unknown>> } = {},
) {
  const http = () => request(app.getHttpServer());
  const merchant = (
    await http()
      .post('/v1/admin/merchants')
      .set(admin.auth)
      .send({ countryCode: t.code, legalName: 'Chez Test SARL', displayName: 'Chez Test', type: opts.type ?? 'RESTAURANT' })
      .expect(201)
  ).body;
  const store = (
    await http()
      .post(`/v1/admin/merchants/${merchant.id}/stores`)
      .set(admin.auth)
      .send({
        cityId: t.cityId,
        name: 'Chez Test Centre',
        category: { RESTAURANT: 'restaurants', GROCERY: 'supermarche', SHOP: 'mode' }[opts.type ?? 'RESTAURANT'],
        avgPrepMinutes: 20,
        pickupEnabled: opts.pickup ?? true,
        minimumOrderMinor: opts.minimumOrderMinor ?? null,
        addressText: 'Rue du test',
        landmark: 'Face à la pharmacie',
        quartier: 'Centre',
        phone: '699000111',
        location: STORE_PIN,
      })
      .expect(201)
  ).body;
  // The owner accepts the current merchant terms before the store can open (§16.15); recorded here as the admin.
  const catalogue = app.get(CatalogueService);
  const terms = await catalogue.currentMerchantTerms();
  if (terms) await catalogue.acceptMerchantTerms(merchant.id, terms.version, { id: admin.userId });
  await http().put(`/v1/admin/stores/${store.id}/hours`).set(admin.auth).send({ hours: ALWAYS_OPEN, reason: 'test hours' }).expect(200);
  await http().post(`/v1/admin/stores/${store.id}/status`).set(admin.auth).send({ status: 'OPEN', reason: 'test' }).expect(201);
  const products = [];
  for (const p of opts.products ?? [
    {
      nameFr: 'Poulet DG',
      nameEn: 'Chicken DG',
      priceMinor: '3500',
      status: 'ACTIVE',
      modifierGroups: [
        { nameFr: 'Taille', nameEn: 'Size', minSelect: 1, maxSelect: 1, modifiers: [{ nameFr: 'Normal', nameEn: 'Regular', priceDeltaMinor: '0' }, { nameFr: 'Grand', nameEn: 'Large', priceDeltaMinor: '1000' }] },
        { nameFr: 'Sauce', nameEn: 'Sauce', minSelect: 0, maxSelect: 2, modifiers: [{ nameFr: 'Piment', nameEn: 'Chili', priceDeltaMinor: '0' }, { nameFr: 'Arachide', nameEn: 'Peanut', priceDeltaMinor: '200' }] },
      ],
    },
    { nameFr: 'Jus de bissap', nameEn: 'Bissap juice', priceMinor: '500', status: 'ACTIVE' },
  ]) {
    products.push((await http().post(`/v1/admin/stores/${store.id}/products`).set(admin.auth).send(p).expect(201)).body);
  }
  if (opts.approve !== false) {
    await http().patch(`/v1/admin/merchants/${merchant.id}/status`).set(admin.auth).send({ status: 'APPROVED', reason: 'verified' }).expect(200);
  }
  return { merchant, store, products };
}
