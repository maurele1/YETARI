import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { normalisePhone } from '../auth/identity';
import { badRequest, conflict, notFound } from '../common/errors';
import type { MerchantInput, StoreCategoryInput, StoreExceptionInput, StoreHoursInput, StoreInput, StoreStatusInput, StoreUpdate } from '../contracts/schemas';
import { LegalService } from '../auth/legal.service';
import { MediaService } from '../media/media.service';
import type { Prisma } from '../generated/prisma/client';
import type { StoreStatus } from '../generated/prisma/enums';
import { GeoRepository, type LatLng } from '../geo/geo.repository';
import { PrismaService } from '../prisma/prisma.service';
import type { Actor } from '../rules/rules.service';
import { isOpenAt } from './opening-hours';
import { customerProductWhere, orderableVariantWhere, productInclude, ProductsService } from './products.service';
import { ORDER_TYPE_OF_MERCHANT, ReadinessService } from './readiness.service';

const DEFAULT_PAGE = 20; // not-a-rule: list page size (§12.1 light data use)

export const storeInclude = {
  merchant: { select: { id: true, type: true, status: true, countryCode: true, displayName: true } },
  hours: { orderBy: [{ weekday: 'asc' }, { opens: 'asc' }] },
  exceptions: { orderBy: { date: 'asc' } },
  logo: true,
  cover: true,
} satisfies Prisma.StoreInclude;

export type StoreRow = Prisma.StoreGetPayload<{ include: typeof storeInclude }>;

const money = (amountMinor: bigint, currency: string) => ({ amountMinor: amountMinor.toString(), currency });

/**
 * Merchants, stores, opening hours and products with modifiers (§16.3, basics
 * of §16.15). Step 1.5 adds variants, stock movements, photos and the partner
 * portal; this step gives what quotes and orders need.
 */
@Injectable()
export class CatalogueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoRepository,
    private readonly audit: AuditService,
    private readonly readiness: ReadinessService,
    private readonly products: ProductsService,
    private readonly media: MediaService,
    private readonly legal: LegalService,
  ) {}

  async timeZoneOfCity(cityId: string): Promise<string> {
    const c = await this.prisma.city.findUnique({ where: { id: cityId }, select: { timeZone: true, country: { select: { timeZone: true } } } });
    if (!c) throw notFound('CITY_NOT_FOUND');
    return c.timeZone ?? c.country.timeZone;
  }

  openNow(store: Pick<StoreRow, 'hours' | 'exceptions'>, timeZone: string, at: Date = new Date()): boolean {
    return isOpenAt(store.hours, store.exceptions, at, timeZone);
  }

  /** Approved merchant, not archived, OPEN/BUSY and inside opening hours (§16.3). */
  acceptingOrders(store: Pick<StoreRow, 'merchant' | 'archivedAt' | 'status' | 'hours' | 'exceptions'>, timeZone: string, at: Date = new Date()): boolean {
    return (
      store.merchant.status === 'APPROVED' &&
      !store.archivedAt &&
      (store.status === 'OPEN' || store.status === 'BUSY') &&
      this.openNow(store, timeZone, at)
    );
  }

  presentStore(store: StoreRow, location: LatLng, timeZone: string, at: Date = new Date()) {
    return {
      id: store.id,
      merchantId: store.merchantId,
      name: store.name,
      merchantType: store.merchant.type,
      category: store.category,
      status: store.status,
      openNow: this.openNow(store, timeZone, at),
      acceptingOrders: this.acceptingOrders(store, timeZone, at),
      prepMinutes: store.avgPrepMinutes + (store.status === 'BUSY' ? store.busyExtraMinutes : 0),
      deliveryEnabled: store.deliveryEnabled,
      pickupEnabled: store.pickupEnabled,
      minimumOrder: store.minimumOrderMinor === null ? null : money(store.minimumOrderMinor, store.currency),
      location,
      quartier: store.quartier,
      landmark: store.landmark,
      zoneId: store.zoneId,
      logo: store.logo && store.logo.status === 'APPROVED' ? this.media.present(store.logo) : null,
      verified: store.verifiedAt !== null,
    };
  }

  // ───────────── Customer browsing ─────────────

  /**
   * Stores customers can see in a city (§16.29 merchant readiness): approved,
   * open now, at least one active in-stock product, and delivery or pickup
   * switched on in the store's zone.
   */
  async listStores(q: { city: string; category?: string; type?: StoreRow['merchant']['type']; fulfilment?: 'DELIVERY' | 'PICKUP'; ids?: readonly string[]; cursor?: string; limit?: number }, at: Date = new Date()) {
    const timeZone = await this.timeZoneOfCity(q.city);
    const take = q.limit ?? DEFAULT_PAGE;
    const rows = await this.prisma.store.findMany({
      where: {
        cityId: q.city,
        ...(q.ids ? { id: { in: [...q.ids] } } : {}),
        ...(q.fulfilment === 'DELIVERY' ? { deliveryEnabled: true } : q.fulfilment === 'PICKUP' ? { pickupEnabled: true } : {}),
        archivedAt: null,
        status: { in: ['OPEN', 'BUSY'] },
        category: q.category,
        merchant: { status: 'APPROVED', ...(q.type ? { type: q.type } : {}) },
        products: { some: { ...customerProductWhere, variants: { some: orderableVariantWhere } } },
      },
      include: storeInclude,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: take + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, take);
    const locations = await this.geo.storeLocations(page.map((s) => s.id));
    const city = await this.prisma.city.findUniqueOrThrow({ where: { id: q.city }, select: { countryCode: true } });
    const items = [];
    for (const s of page) {
      if (!this.acceptingOrders(s, timeZone, at) || !s.zoneId) continue;
      const type = ORDER_TYPE_OF_MERCHANT[s.merchant.type];
      const place = { countryCode: city.countryCode, cityId: s.cityId, zoneIds: [s.zoneId] };
      const delivery = s.deliveryEnabled && (await this.readiness.check(type, 'DELIVERY', place, at)).modulesOff.length === 0;
      const pickup = s.pickupEnabled && (await this.readiness.check(type, 'PICKUP', place, at)).available;
      if (!delivery && !pickup) continue;
      if ((q.fulfilment === 'DELIVERY' && !delivery) || (q.fulfilment === 'PICKUP' && !pickup)) continue;
      items.push({ ...this.presentStore(s, locations.get(s.id) as LatLng, timeZone, at), deliveryEnabled: delivery, pickupEnabled: pickup });
    }
    return { items, nextCursor: rows.length > take ? (page[page.length - 1]?.id ?? null) : null };
  }

  /** A store page (§16.15) with its products; customers see only active, approved, published ones. */
  async storeDetail(id: string, opts: { includeInactive?: boolean } = {}, at: Date = new Date()) {
    const merchantView = opts.includeInactive === true;
    const store = await this.prisma.store.findFirst({
      where: { id, ...(merchantView ? {} : { archivedAt: null, merchant: { status: 'APPROVED' } }) },
      include: {
        ...storeInclude,
        products: {
          where: merchantView ? {} : customerProductWhere,
          orderBy: [{ position: 'asc' }, { nameFr: 'asc' }],
          include: productInclude,
        },
      },
    });
    if (!store) throw notFound('STORE_NOT_FOUND');
    const timeZone = await this.timeZoneOfCity(store.cityId);
    const location = (await this.geo.storeLocations([store.id])).get(store.id) as LatLng;
    const audience = merchantView ? 'merchant' : 'customer';
    const present = await this.products.presenter(store.products, store.merchant.countryCode, audience, at);
    const media = (m: StoreRow['logo']) => (m && (merchantView || m.status === 'APPROVED') ? this.media.present(m) : null);
    return {
      ...this.presentStore(store, location, timeZone, at),
      logo: media(store.logo),
      description: { fr: store.descriptionFr, en: store.descriptionEn },
      addressText: store.addressText,
      hours: store.hours.map((h) => ({ weekday: h.weekday, opens: h.opens, closes: h.closes })),
      exceptions: store.exceptions.map((e) => ({ date: e.date, closed: e.closed, opens: e.opens, closes: e.closes, note: e.note })),
      cover: media(store.cover),
      returnPolicy: { fr: store.returnPolicyFr, en: store.returnPolicyEn },
      returnWindowDays: store.returnWindowDays,
      servedZoneIds: store.servedZoneIds,
      hideOutOfStock: store.hideOutOfStock,
      products: store.products.map((p) => present(p, { hideUnavailable: store.hideOutOfStock })).filter((p) => merchantView || p.variants.length > 0),
    };
  }

  // ───────────── Store categories (§16.15: editable list) ─────────────

  async categories(includeInactive = false) {
    const rows = await this.prisma.storeCategory.findMany({ where: includeInactive ? {} : { active: true }, orderBy: [{ position: 'asc' }, { key: 'asc' }] });
    return rows.map((c) => ({ key: c.key, name: { fr: c.nameFr, en: c.nameEn }, merchantTypes: c.merchantTypes, position: c.position, active: c.active }));
  }

  async saveCategory(input: z.infer<typeof StoreCategoryInput>, actor: Actor) {
    const { reason, ...data } = input;
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.storeCategory.findUnique({ where: { key: data.key } });
      const row = await tx.storeCategory.upsert({ where: { key: data.key }, create: data, update: data });
      await this.audit.record({ actorId: actor.id, action: 'store_category.saved', targetType: 'store_category', targetId: data.key, before, after: data, reason, ip: actor.ip }, tx);
      return { key: row.key, name: { fr: row.nameFr, en: row.nameEn }, merchantTypes: row.merchantTypes, position: row.position, active: row.active };
    });
  }

  private async assertCategory(key: string, merchantType: StoreRow['merchant']['type']) {
    const c = await this.prisma.storeCategory.findUnique({ where: { key } });
    if (!c || !c.active || (c.merchantTypes.length > 0 && !c.merchantTypes.includes(merchantType))) throw badRequest('STORE_CATEGORY_INVALID', { category: key });
  }

  private async assertServedZones(cityId: string, zoneIds: string[]) {
    if (zoneIds.length === 0) return;
    const n = await this.prisma.zone.count({ where: { id: { in: zoneIds }, cityId, kind: 'OPERATING' } });
    if (n !== new Set(zoneIds).size) throw badRequest('ZONE_NOT_FOUND');
  }

  // ───────────── Merchant terms (§16.13) and verification ─────────────

  /** The current merchant terms, if any are published. */
  async currentMerchantTerms() {
    return (await this.legal.current()).find((d) => d.kind === 'MERCHANT_TERMS') ?? null;
  }

  async acceptMerchantTerms(merchantId: string, version: string, actor: Actor) {
    const doc = await this.currentMerchantTerms();
    if (!doc || doc.version !== version) throw badRequest('TERMS_ACCEPTANCE_REQUIRED', { kind: 'MERCHANT_TERMS' });
    return this.prisma.$transaction(async (tx) => {
      const m = await tx.merchant.update({ where: { id: merchantId }, data: { termsDocumentId: doc.id, termsAcceptedBy: actor.id, termsAcceptedAt: new Date() } });
      await tx.legalAcceptance.createMany({ data: [{ userId: actor.id, documentId: doc.id, ip: actor.ip ?? null }], skipDuplicates: true });
      await this.audit.record({ actorId: actor.id, action: 'merchant.terms_accepted', targetType: 'merchant', targetId: merchantId, after: { kind: 'MERCHANT_TERMS', version }, reason: 'accepted', ip: actor.ip }, tx);
      return { merchantId: m.id, version, acceptedAt: (m.termsAcceptedAt as Date).toISOString() };
    });
  }

  /** "Verified" badge after admin checks; afterwards new photos no longer wait for moderation. */
  async verifyStore(id: string, verified: boolean, reason: string, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const s = await tx.store.findUnique({ where: { id } });
      if (!s) throw notFound('STORE_NOT_FOUND');
      const updated = await tx.store.update({ where: { id }, data: verified ? { verifiedAt: s.verifiedAt ?? new Date(), verifiedBy: actor.id } : { verifiedAt: null, verifiedBy: null } });
      await this.audit.record({ actorId: actor.id, action: verified ? 'store.verified' : 'store.unverified', targetType: 'store', targetId: id, before: { verified: s.verifiedAt !== null }, after: { verified }, reason, ip: actor.ip }, tx);
      return { id, verified: updated.verifiedAt !== null };
    });
  }

  // ───────────── Admin: merchants and stores ─────────────

  async createMerchant(input: z.infer<typeof MerchantInput>, actor: Actor) {
    const country = await this.prisma.country.findUnique({ where: { code: input.countryCode } });
    if (!country) throw notFound('COUNTRY_NOT_FOUND');
    return this.prisma.$transaction(async (tx) => {
      const m = await tx.merchant.create({ data: { ...input, taxId: input.taxId ?? null, createdBy: actor.id } });
      await this.audit.record({ actorId: actor.id, action: 'merchant.created', targetType: 'merchant', targetId: m.id, after: m, reason: 'created', ip: actor.ip }, tx);
      return m;
    });
  }

  async setMerchantStatus(id: string, status: 'APPROVED' | 'SUSPENDED', reason: string, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const m = await tx.merchant.findUnique({ where: { id } });
      if (!m) throw notFound('MERCHANT_NOT_FOUND');
      const updated = await tx.merchant.update({ where: { id }, data: { status, approvedAt: status === 'APPROVED' ? new Date() : m.approvedAt } });
      await this.audit.record({ actorId: actor.id, action: `merchant.${status.toLowerCase()}`, targetType: 'merchant', targetId: id, before: { status: m.status }, after: { status }, reason, ip: actor.ip }, tx);
      return updated;
    });
  }

  private async operatingZone(cityId: string, location: LatLng) {
    const zone = await this.geo.operatingZoneAt(location, cityId);
    if (!zone) throw badRequest('OUT_OF_ZONE');
    return zone;
  }

  async createStore(merchantId: string, input: z.infer<typeof StoreInput>, actor: Actor) {
    const merchant = await this.prisma.merchant.findUnique({ where: { id: merchantId } });
    if (!merchant) throw notFound('MERCHANT_NOT_FOUND');
    const city = await this.prisma.city.findUnique({ where: { id: input.cityId }, include: { country: true } });
    if (!city || city.countryCode !== merchant.countryCode) throw badRequest('CITY_NOT_IN_MERCHANT_COUNTRY');
    const zone = await this.operatingZone(city.id, input.location);
    await this.assertCategory(input.category, merchant.type);
    await this.assertServedZones(city.id, input.servedZoneIds);
    const phoneE164 = normalisePhone(input.phone, city.country);
    const minimum = input.minimumOrderMinor ? BigInt(input.minimumOrderMinor) : null;
    if (minimum !== null && minimum < 0n) throw badRequest('PRICE_INVALID', { field: 'minimumOrderMinor' });
    return this.prisma.$transaction(async (tx) => {
      const store = await tx.store.create({
        data: {
          merchantId,
          cityId: city.id,
          zoneId: zone.id,
          name: input.name,
          descriptionFr: input.descriptionFr ?? null,
          descriptionEn: input.descriptionEn ?? null,
          category: input.category,
          avgPrepMinutes: input.avgPrepMinutes,
          minimumOrderMinor: minimum,
          currency: city.country.currency,
          deliveryEnabled: input.deliveryEnabled,
          pickupEnabled: input.pickupEnabled,
          addressText: input.addressText,
          landmark: input.landmark,
          quartier: input.quartier,
          phoneE164,
          returnPolicyFr: input.returnPolicyFr ?? null,
          returnPolicyEn: input.returnPolicyEn ?? null,
          returnWindowDays: input.returnWindowDays ?? null,
          servedZoneIds: input.servedZoneIds,
          hideOutOfStock: input.hideOutOfStock,
        },
      });
      await this.geo.setStoreLocation(store.id, input.location, tx);
      await this.audit.record({ actorId: actor.id, action: 'store.created', targetType: 'store', targetId: store.id, after: { ...input, zoneId: zone.id }, reason: 'created', ip: actor.ip }, tx);
      return store;
    });
  }

  async updateStore(id: string, input: z.infer<typeof StoreUpdate>, actor: Actor) {
    const store = await this.prisma.store.findUnique({ where: { id }, include: { merchant: true } });
    if (!store) throw notFound('STORE_NOT_FOUND');
    const country = await this.prisma.country.findUniqueOrThrow({ where: { code: store.merchant.countryCode } });
    const zone = input.location ? await this.operatingZone(store.cityId, input.location) : null;
    if (input.category) await this.assertCategory(input.category, store.merchant.type);
    if (input.servedZoneIds) await this.assertServedZones(store.cityId, input.servedZoneIds);
    const mediaIds = [input.logoId, input.coverId].filter((x): x is string => typeof x === 'string');
    await this.media.assertUsable(id, mediaIds);
    const { reason, location, phone, minimumOrderMinor, ...rest } = input;
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.store.update({
        where: { id },
        data: {
          ...rest,
          ...(phone ? { phoneE164: normalisePhone(phone, country) } : {}),
          ...(minimumOrderMinor !== undefined ? { minimumOrderMinor: minimumOrderMinor === null ? null : BigInt(minimumOrderMinor) } : {}),
          ...(zone ? { zoneId: zone.id } : {}),
        },
      });
      if (location) await this.geo.setStoreLocation(id, location, tx);
      await this.audit.record({ actorId: actor.id, action: 'store.updated', targetType: 'store', targetId: id, after: input, reason, ip: actor.ip }, tx);
      return updated;
    });
  }

  async setHours(id: string, input: z.infer<typeof StoreHoursInput>, actor: Actor) {
    for (const h of input.hours) if (h.opens === h.closes) throw badRequest('HOURS_INVALID');
    return this.prisma.$transaction(async (tx) => {
      const store = await tx.store.findUnique({ where: { id }, include: { hours: true } });
      if (!store) throw notFound('STORE_NOT_FOUND');
      await tx.storeHours.deleteMany({ where: { storeId: id } });
      await tx.storeHours.createMany({ data: input.hours.map((h) => ({ ...h, storeId: id })) });
      await this.audit.record(
        { actorId: actor.id, action: 'store.hours_set', targetType: 'store', targetId: id, before: store.hours.map(({ weekday, opens, closes }) => ({ weekday, opens, closes })), after: input.hours, reason: input.reason, ip: actor.ip },
        tx,
      );
      return input.hours;
    });
  }

  async setException(id: string, input: z.infer<typeof StoreExceptionInput>, actor: Actor) {
    if (!input.closed && (!input.opens || !input.closes || input.opens === input.closes)) throw badRequest('HOURS_INVALID');
    const store = await this.prisma.store.findUnique({ where: { id } });
    if (!store) throw notFound('STORE_NOT_FOUND');
    const data = { closed: input.closed, opens: input.closed ? null : (input.opens ?? null), closes: input.closed ? null : (input.closes ?? null), note: input.note ?? null };
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.storeException.upsert({ where: { storeId_date: { storeId: id, date: input.date } }, create: { storeId: id, date: input.date, ...data }, update: data });
      await this.audit.record({ actorId: actor.id, action: 'store.exception_set', targetType: 'store', targetId: id, after: { date: input.date, ...data }, reason: input.reason, ip: actor.ip }, tx);
      return row;
    });
  }

  async removeException(id: string, date: string, reason: string, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.storeException.deleteMany({ where: { storeId: id, date } });
      if (r.count === 0) throw notFound('NOT_FOUND');
      await this.audit.record({ actorId: actor.id, action: 'store.exception_removed', targetType: 'store', targetId: id, before: { date }, reason, ip: actor.ip }, tx);
    });
  }

  /** OPEN | BUSY (+ extra minutes) | PAUSED | CLOSED, by the merchant or staff (§16.3). Reopening clears auto-pause. */
  async setStatus(id: string, input: z.infer<typeof StoreStatusInput>, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const store = await tx.store.findUnique({ where: { id } });
      if (!store || store.archivedAt) throw notFound('STORE_NOT_FOUND');
      const reopening = input.status === 'OPEN' || input.status === 'BUSY';
      if (reopening) {
        // Merchants accept the current merchant terms before a store goes live (§16.15, §16.13).
        const terms = await this.currentMerchantTerms();
        const merchant = await tx.merchant.findUniqueOrThrow({ where: { id: store.merchantId }, select: { termsDocumentId: true } });
        if (terms && merchant.termsDocumentId !== terms.id) throw conflict('MERCHANT_TERMS_REQUIRED', { version: terms.version });
      }
      const updated = await tx.store.update({
        where: { id },
        data: {
          status: input.status as StoreStatus,
          busyExtraMinutes: input.status === 'BUSY' ? (input.busyExtraMinutes ?? store.busyExtraMinutes) : 0,
          ...(reopening ? { missedInARow: 0, autoPausedAt: null } : {}),
        },
      });
      await this.audit.record(
        { actorId: actor.id, action: 'store.status_set', targetType: 'store', targetId: id, before: { status: store.status }, after: { status: input.status, busyExtraMinutes: updated.busyExtraMinutes }, reason: input.reason ?? input.status, ip: actor.ip },
        tx,
      );
      return updated;
    });
  }

  async listMerchants(where: Prisma.MerchantWhereInput) {
    return this.prisma.merchant.findMany({ where, orderBy: { displayName: 'asc' }, include: { stores: { select: { id: true, name: true, status: true, cityId: true, archivedAt: true } } } });
  }

  /** Used by order flows: refuses archived stores. */
  async storeForOrder(id: string) {
    const store = await this.prisma.store.findUnique({ where: { id }, include: storeInclude });
    if (!store || store.archivedAt) throw notFound('STORE_NOT_FOUND');
    return store;
  }

}
