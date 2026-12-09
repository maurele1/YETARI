import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import type { Order } from '../generated/prisma/client';
import { CatalogueService } from '../catalogue/catalogue.service';
import { customerProductWhere, orderableVariantWhere, productInclude, ProductsService } from '../catalogue/products.service';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import { GeoRepository } from '../geo/geo.repository';
import { LiveGateway } from '../live/live.gateway';
import { OrderEvents } from '../orders/order-events';
import { TERMINAL_FULFILMENT } from '../orders/state/transitions';
import { DispatchService } from './dispatch.service';
import { ExceptionsService } from '../exceptions/exceptions.service';
import { presentCancellation } from '../orders/cancellation/cancellation.service';

const SEARCH_LIMIT = 30; // not-a-rule: results per search
const FAVOURITES_LIMIT = 100; // not-a-rule: favourites shown
const CLOCK_SKEW_MS = 60_000; // not-a-rule: tolerated phone clock drift for position timestamps

/**
 * Customer conveniences (§16.9): search across stores and items
 * (accent-insensitive, fr/en), favourite stores, reorder at today's prices,
 * and order tracking with the rider's last position time (§12.1).
 */
@Injectable()
export class CustomerService implements OnModuleInit, OnModuleDestroy {
  private off: Array<() => void> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogue: CatalogueService,
    private readonly products: ProductsService,
    private readonly orders: OrdersService,
    private readonly dispatch: DispatchService,
    private readonly rules: RulesService,
    private readonly geo: GeoRepository,
    private readonly live: LiveGateway,
    private readonly events: OrderEvents,
    private readonly exceptions: ExceptionsService,
  ) {}

  onModuleInit() {
    // Live location sharing stops by itself when the job ends (§16.23).
    this.off = [
      this.events.onChanged(async (e) => {
        if (TERMINAL_FULFILMENT.some((s) => e.change === `FULFILMENT:${s}`)) await this.prisma.customerLiveLocation.updateMany({ where: { orderId: e.orderId, stoppedAt: null }, data: { stoppedAt: new Date() } });
      }),
    ];
  }

  onModuleDestroy() {
    for (const f of this.off) f();
  }

  /**
   * "Venez me trouver où je suis" (§16.23): the customer shares their position
   * with the rider for this one delivery; the rider hears about each new fix.
   */
  async shareLocation(userId: string, orderId: string, p: { lat: number; lng: number; accuracyMeters?: number | null; at: string }) {
    const o = await this.orders.get(orderId);
    if (o.customerId !== userId) throw forbidden('FORBIDDEN');
    if (o.fulfilmentMethod !== 'DELIVERY' || TERMINAL_FULFILMENT.includes(o.fulfilmentStatus) || o.fulfilmentStatus === 'CREATED') throw conflict('LIVE_LOCATION_NOT_AVAILABLE');
    const at = new Date(p.at);
    if (at.getTime() > Date.now() + CLOCK_SKEW_MS) throw badRequest('LOCATION_IN_FUTURE');
    await this.geo.setCustomerLiveLocation(o.id, userId, { lat: p.lat, lng: p.lng }, p.accuracyMeters ?? null, at);
    if (o.assignedRiderId) this.live.emit(`user:${o.assignedRiderId}`, 'job.location', { orderId: o.id, location: { lat: p.lat, lng: p.lng }, locationAt: at.toISOString() });
    return { sharing: true };
  }

  async stopSharing(userId: string, orderId: string) {
    const o = await this.orders.get(orderId);
    if (o.customerId !== userId) throw forbidden('FORBIDDEN');
    await this.prisma.customerLiveLocation.updateMany({ where: { orderId, stoppedAt: null }, data: { stoppedAt: new Date() } });
    if (o.assignedRiderId) this.live.emit(`user:${o.assignedRiderId}`, 'job.location', { orderId: o.id, location: null, locationAt: null });
    return { sharing: false };
  }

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
    let rider: { firstName: string | null; location: { lat: number; lng: number } | null; locationAt: string | null; stale: boolean } | null = null;
    const active = !TERMINAL_FULFILMENT.includes(o.fulfilmentStatus);
    if (o.assignedRiderId) {
      const [user, presence] = await Promise.all([
        this.prisma.user.findUnique({ where: { id: o.assignedRiderId }, select: { displayName: true } }),
        this.prisma.riderPresence.findUnique({ where: { userId: o.assignedRiderId } }),
      ]);
      const freshness = await this.dispatch.locationFreshness(o.cityId);
      // The position itself only while the rider holds the job (§16.23); always with its time.
      const location = active && o.assignmentStatus === 'ASSIGNED' ? ((await this.geo.riderLocations([o.assignedRiderId])).get(o.assignedRiderId) ?? null) : null;
      rider = { firstName: user?.displayName?.split(/\s+/)[0] ?? null, location, locationAt: presence?.locationAt?.toISOString() ?? null, stale: this.dispatch.isStale(presence?.locationAt ?? null, freshness) };
    }
    const sharing = active ? (await this.geo.customerLiveLocation(o.id)) !== null : false;
    const [issue, cancellation] = await Promise.all([this.exceptions.customerIssue(o.id), active ? null : this.prisma.orderCancellation.findUnique({ where: { orderId: o.id } })]);
    return {
      orderId: o.id,
      version: o.version,
      fulfilmentStatus: o.fulfilmentStatus,
      assignmentStatus: o.assignmentStatus,
      estimatedReadyAt: o.estimatedReadyAt?.toISOString() ?? null,
      rider,
      arrivedAt: o.arrivedAtDropoffAt?.toISOString() ?? null,
      sharingLocation: sharing,
      /** An exception the customer should know about (§16.27), e.g. no rider found. */
      issue,
      /** How a cancelled or failed order was settled: fee and refund (§16.26). */
      cancellation: cancellation ? presentCancellation(cancellation) : null,
      events: events.map((e) => ({ id: e.id, machine: e.machine, actorType: e.actorType, fromState: e.fromState, toState: e.toState, reason: e.reason, createdAt: e.createdAt.toISOString() })),
    };
  }
}
