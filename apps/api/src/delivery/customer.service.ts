import { Injectable } from '@nestjs/common';
import { forbidden, notFound } from '../common/errors';
import type { Order } from '../generated/prisma/client';
import { CatalogueService } from '../catalogue/catalogue.service';
import { customerProductWhere, orderableVariantWhere, productInclude, ProductsService } from '../catalogue/products.service';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import { DispatchService } from './dispatch.service';

const SEARCH_LIMIT = 30; // not-a-rule: results per search
const FAVOURITES_LIMIT = 100; // not-a-rule: favourites shown

/**
 * Customer conveniences (§16.9): search across stores and items
 * (accent-insensitive, fr/en), favourite stores, reorder at today's prices,
 * and order tracking with the rider's last position time (§12.1).
 */
@Injectable()
export class CustomerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogue: CatalogueService,
    private readonly products: ProductsService,
    private readonly orders: OrdersService,
    private readonly dispatch: DispatchService,
    private readonly rules: RulesService,
  ) {}

  /** What a sender may declare and must not send (§16.44), from the Rules center. */
  async parcelOptions(countryCode: string) {
    const [allowed, prohibited] = await Promise.all([
      this.rules.get('orders.parcel.contentCategories', { countryCode }),
      this.rules.get('orders.parcel.prohibitedContents', { countryCode }),
    ]);
    return { contentCategories: allowed.value as string[], prohibitedContents: prohibited.value as string[] };
  }

  async search(cityId: string, q: string) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const productIds = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT p."id" FROM "Product" p JOIN "Store" s ON s."id" = p."storeId"
      WHERE s."cityId" = ${cityId}::uuid AND s."archivedAt" IS NULL
        AND (yetari_fold(p."nameFr") LIKE yetari_fold(${like}) OR yetari_fold(p."nameEn") LIKE yetari_fold(${like}) OR yetari_fold(p."brand") LIKE yetari_fold(${like}))
      LIMIT ${SEARCH_LIMIT * 3}`;
    const storeIds = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Store" WHERE "cityId" = ${cityId}::uuid AND "archivedAt" IS NULL AND yetari_fold("name") LIKE yetari_fold(${like})
      LIMIT ${SEARCH_LIMIT}`;
    const rows = await this.prisma.product.findMany({
      where: { id: { in: productIds.map((r) => r.id) }, ...customerProductWhere, variants: { some: orderableVariantWhere } },
      include: { ...productInclude, store: { select: { id: true, name: true, merchant: { select: { countryCode: true } } } } },
    });
    // Only stores customers can order from now, as on the home screen.
    const visible = await this.catalogue.listStores({ city: cityId, ids: [...new Set([...storeIds.map((r) => r.id), ...rows.map((r) => r.storeId)])], limit: SEARCH_LIMIT * 2 });
    const open = new Map(visible.items.map((s) => [s.id, s]));
    const countryCode = rows[0]?.store.merchant.countryCode ?? 'CM';
    const present = await this.products.presenter(rows, countryCode, 'customer');
    const products = rows
      .filter((r) => open.has(r.storeId))
      .slice(0, SEARCH_LIMIT)
      .map((r) => {
        const p = present(r, { hideUnavailable: true });
        return { id: r.id, storeId: r.storeId, storeName: r.store.name, name: p.name, price: p.variants[0]?.price ?? null, photo: p.photos[0]?.urls.thumb ?? null };
      });
    const matchedStores = new Set(storeIds.map((r) => r.id));
    return { stores: visible.items.filter((s) => matchedStores.has(s.id)).slice(0, SEARCH_LIMIT), products };
  }

  async favourites(userId: string, cityId: string) {
    const rows = await this.prisma.favouriteStore.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: FAVOURITES_LIMIT });
    if (rows.length === 0) return [];
    const stores = await this.catalogue.listStores({ city: cityId, ids: rows.map((r) => r.storeId), limit: FAVOURITES_LIMIT });
    const order = new Map(rows.map((r, i) => [r.storeId, i]));
    return stores.items.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }

  async favouriteIds(userId: string): Promise<string[]> {
    return (await this.prisma.favouriteStore.findMany({ where: { userId }, select: { storeId: true } })).map((r) => r.storeId);
  }

  async setFavourite(userId: string, storeId: string, on: boolean) {
    if (on) {
      const store = await this.prisma.store.findFirst({ where: { id: storeId, archivedAt: null }, select: { id: true } });
      if (!store) throw notFound('STORE_NOT_FOUND');
      await this.prisma.favouriteStore.upsert({ where: { userId_storeId: { userId, storeId } }, create: { userId, storeId }, update: {} });
    } else {
      await this.prisma.favouriteStore.deleteMany({ where: { userId, storeId } });
    }
    return { storeIds: await this.favouriteIds(userId) };
  }

  /** The cart of a past order, keeping only what can still be ordered; the app quotes it again (§16.9). */
  async reorder(userId: string, orderId: string) {
    const o = await this.orders.get(orderId);
    if (o.customerId !== userId) throw forbidden('FORBIDDEN');
    if (!o.storeId) throw notFound('REORDER_NOT_POSSIBLE');
    const quote = await this.prisma.quote.findUniqueOrThrow({ where: { id: o.quoteId }, select: { request: true } });
    const asked = ((quote.request as { items?: Array<{ productId: string; variantId?: string | null; quantity: number; modifierIds?: string[] }> }).items ?? []).filter(Boolean);
    const products = await this.prisma.product.findMany({
      where: { id: { in: asked.map((i) => i.productId) }, storeId: o.storeId, ...customerProductWhere },
      include: { variants: { where: orderableVariantWhere, select: { id: true, isDefault: true } }, modifierGroups: { include: { modifiers: { select: { id: true, inStock: true } } } } },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const names = new Map(o.items.map((i) => [i.productId, { fr: i.nameFr, en: i.nameEn }]));
    const items: Array<{ productId: string; variantId: string | null; quantity: number; modifierIds: string[]; name: { fr: string; en: string } }> = [];
    const unavailable: Array<{ name: { fr: string; en: string } }> = [];
    for (const i of asked) {
      const p = byId.get(i.productId);
      const name = p ? { fr: p.nameFr, en: p.nameEn } : (names.get(i.productId) ?? { fr: '', en: '' });
      const variantOk = p && (i.variantId ? p.variants.some((v) => v.id === i.variantId) : p.variants.length > 0);
      const modifiers = new Set(p?.modifierGroups.flatMap((g) => g.modifiers.filter((m) => m.inStock).map((m) => m.id)) ?? []);
      if (!p || !variantOk || (i.modifierIds ?? []).some((m) => !modifiers.has(m))) {
        unavailable.push({ name });
        continue;
      }
      items.push({ productId: p.id, variantId: i.variantId ?? null, quantity: i.quantity, modifierIds: i.modifierIds ?? [], name });
    }
    return { storeId: o.storeId, items, unavailable };
  }

  async tracking(o: Order) {
    const events = await this.orders.events(o.id);
    let rider: { firstName: string | null; locationAt: string | null; stale: boolean } | null = null;
    if (o.assignedRiderId) {
      const [user, presence] = await Promise.all([
        this.prisma.user.findUnique({ where: { id: o.assignedRiderId }, select: { displayName: true } }),
        this.prisma.riderPresence.findUnique({ where: { userId: o.assignedRiderId } }),
      ]);
      const freshness = await this.dispatch.locationFreshness(o.cityId);
      rider = { firstName: user?.displayName?.split(/\s+/)[0] ?? null, locationAt: presence?.locationAt?.toISOString() ?? null, stale: this.dispatch.isStale(presence?.locationAt ?? null, freshness) };
    }
    return {
      orderId: o.id,
      version: o.version,
      fulfilmentStatus: o.fulfilmentStatus,
      assignmentStatus: o.assignmentStatus,
      estimatedReadyAt: o.estimatedReadyAt?.toISOString() ?? null,
      rider,
      events: events.map((e) => ({ id: e.id, machine: e.machine, actorType: e.actorType, fromState: e.fromState, toState: e.toState, reason: e.reason, createdAt: e.createdAt.toISOString() })),
    };
  }
}
