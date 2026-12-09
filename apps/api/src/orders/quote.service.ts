import { Injectable } from '@nestjs/common';
import { isCurrencyCode } from '@yetari/money';
import type { z } from 'zod';
import { AddressesService } from '../addresses/addresses.service';
import { normalisePhone } from '../auth/identity';
import { CatalogueService, type StoreRow } from '../catalogue/catalogue.service';
import { canOrder, effectivePrice, type OptionType } from '../catalogue/variants';
import { ORDER_TYPE_OF_MERCHANT, ReadinessService } from '../catalogue/readiness.service';
import { badRequest, conflict, notFound } from '../common/errors';
import type { AddressRef, QuoteRequest } from '../contracts/schemas';
import { Prisma, type Quote } from '../generated/prisma/client';
import type { OrderType, SizeClass } from '../generated/prisma/enums';
import { GeoRepository, type LatLng, type ZoneRow } from '../geo/geo.repository';
import { RoutingService } from '../maps/routing.service';
import type { RouteInfo } from '../maps/maps.types';
import { computeFees, type FeeLine, type FeeResult, type TaxConfig } from '../pricing/calculator';
import { MatrixService, type MatrixPrice } from '../pricing/matrix.service';
import { PricingService, type ResolvedPrice } from '../pricing/pricing.service';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import { CapacityService, type Load } from './capacity.service';

export type QuoteInput = z.infer<typeof QuoteRequest>;

const SIZE_ORDER: readonly SizeClass[] = ['SMALL', 'MEDIUM', 'LARGE', 'BULKY'];
const PRICE_KEYS = [
  'delivery.mode',
  'delivery.distanceFee',
  'delivery.sizeSupplement',
  'delivery.smallOrder',
  'delivery.serviceFee',
  'surcharge.rain',
  'surcharge.night',
  'surcharge.peak',
  'surcharge.cap',
  'pickup.fee',
  'scheduling.fee',
  'parcel.insurance',
  'commission.merchant',
  'riderPay.delivery',
] as const;
/** Delivery riders' vehicle profile for routing; capacity-based vehicle choice arrives with §16.28 (step 1.7b). */
const DELIVERY_ROUTE_MODE = 'MOTO' as const;

export interface AddressSnapshot {
  location: LatLng;
  pinSource: string | null;
  landmark: string;
  quartier: string;
  details: string | null;
  contactName: string;
  contactPhone: string;
  zoneId: string;
  zoneName: { fr: string; en: string };
  neighbourhoodId: string | null;
  storeName?: string;
}

export interface ItemSnapshot {
  productId: string;
  name: { fr: string; en: string };
  quantity: number;
  unitPrice: { amountMinor: string; currency: string };
  options: Array<{ group: { fr: string; en: string }; name: { fr: string; en: string }; priceDelta: { amountMinor: string; currency: string } }>;
  lineTotal: { amountMinor: string; currency: string };
  ageRestricted: boolean;
  productVersion: number;
  variantId: string;
  variant: { sku: string; options: Array<{ type: { fr: string; en: string }; value: string }> } | null;
  variantVersion: number;
}

interface Built {
  countryCode: string;
  cityId: string;
  currency: string;
  store: StoreRow | null;
  items: ItemSnapshot[];
  pickup: AddressSnapshot | null;
  dropoff: AddressSnapshot | null;
  fees: FeeResult;
  route: RouteInfo | null;
  matrix: MatrixPrice | null;
  prices: Map<string, ResolvedPrice>;
  taxes: Array<TaxConfig & { id: string }>;
  parcel: Record<string, unknown> | null;
  ageRestricted: boolean;
  subtotalMinor: bigint;
  load: Load;
}

const money = (amountMinor: bigint, currency: string) => ({ amountMinor: amountMinor.toString(), currency });
const iso = (d: Date) => d.toISOString();

export function presentLines(lines: readonly FeeLine[] | unknown) {
  return (lines as Array<{ kind: string; amount: { amountMinor: string; currency: string }; included: boolean; details?: Record<string, unknown> }>).map((l) => ({
    kind: l.kind,
    label: `quote.line.${l.kind}`,
    amount: l.amount,
    included: l.included,
    ...(l.details ? { details: l.details } : {}),
  }));
}

/**
 * Backend quote/pricing service (§11.2, §16.7): validates the cart, addresses,
 * zones and service switches, routes the trip, reads every price from the
 * Pricing center and stores an immutable quote that expires.
 */
@Injectable()
export class QuoteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogue: CatalogueService,
    private readonly addresses: AddressesService,
    private readonly geo: GeoRepository,
    private readonly routing: RoutingService,
    private readonly pricing: PricingService,
    private readonly matrix: MatrixService,
    private readonly rules: RulesService,
    private readonly readiness: ReadinessService,
    private readonly capacity: CapacityService,
  ) {}

  async create(customerId: string, input: QuoteInput, at: Date = new Date()): Promise<Quote> {
    const b = await this.build(customerId, input, at);
    const validity = (await this.rules.get('orders.quoteValidity', { cityId: b.cityId }, at)).value as number;
    const pricing = {
      prices: Object.fromEntries([...b.prices.values()].map((r) => [r.key, r.source])),
      deliveryFee: b.fees.deliveryFee,
      matrix: b.matrix ? { versionId: b.matrix.versionId, version: b.matrix.version, direction: b.matrix.direction } : null,
      taxes: b.taxes.map((t) => ({ id: t.id, code: t.code, rateBps: t.rateBps, pricesIncludeTax: t.pricesIncludeTax, confirmed: t.confirmed })),
      partner: {
        riderPay: b.fees.partner.riderPay ? money(b.fees.partner.riderPay.amountMinor, b.currency) : null,
        merchantCommission: b.fees.partner.merchantCommission ? money(b.fees.partner.merchantCommission.amountMinor, b.currency) : null,
      },
    };
    return this.prisma.quote.create({
      data: {
        customerId,
        countryCode: b.countryCode,
        cityId: b.cityId,
        currency: b.currency,
        type: input.type,
        fulfilmentMethod: input.fulfilmentMethod,
        storeId: b.store?.id ?? null,
        request: input as unknown as Prisma.InputJsonValue,
        pickup: b.pickup ? (b.pickup as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        dropoff: b.dropoff ? (b.dropoff as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        items: b.items as unknown as Prisma.InputJsonValue,
        lines: b.fees.lines.map((l) => ({ kind: l.kind, amount: money(l.amount.amountMinor, b.currency), included: l.included, ...(l.details ? { details: l.details } : {}) })) as unknown as Prisma.InputJsonValue,
        subtotalMinor: b.subtotalMinor,
        totalMinor: b.fees.total.amountMinor,
        tipMinor: BigInt(input.tipMinor),
        distanceMeters: b.route?.distanceMeters ?? null,
        routing: b.route ? (b.route as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        pricing: JSON.parse(JSON.stringify(pricing)) as Prisma.InputJsonValue,
        parcel: b.parcel ? (b.parcel as Prisma.InputJsonValue) : Prisma.DbNull,
        ageRestricted: b.ageRestricted,
        sizeClass: b.load.sizeClass,
        weightGrams: b.load.weightGrams,
        equipment: [...b.load.equipment],
        pickupZoneId: b.pickup?.zoneId ?? null,
        dropoffZoneId: b.dropoff?.zoneId ?? null,
        expiresAt: new Date(at.getTime() + validity * 1000), // not-a-rule: seconds to ms
      },
    });
  }

  async getOwned(customerId: string, id: string): Promise<Quote> {
    const q = await this.prisma.quote.findFirst({ where: { id, customerId } });
    if (!q) throw notFound('QUOTE_NOT_FOUND');
    return q;
  }

  present(q: Quote) {
    const parcel = q.parcel as Record<string, string | boolean> | null;
    const routing = q.routing as RouteInfo | null;
    const req = q.request as unknown as QuoteInput;
    const cash = req.paymentMethod === 'CASH';
    return {
      id: q.id,
      type: q.type,
      fulfilmentMethod: q.fulfilmentMethod,
      storeId: q.storeId,
      currency: q.currency,
      items: q.items as unknown as ItemSnapshot[],
      pickup: (q.pickup as unknown as AddressSnapshot | null) ?? null,
      dropoff: (q.dropoff as unknown as AddressSnapshot | null) ?? null,
      lines: presentLines(q.lines),
      subtotal: money(q.subtotalMinor, q.currency),
      tip: money(q.tipMinor, q.currency),
      total: money(q.totalMinor, q.currency),
      paymentMethod: req.paymentMethod,
      // §16.31: cash is only paid to the merchant on site; everything else is collected by the platform.
      payee: cash && q.fulfilmentMethod !== 'DELIVERY' ? { chargedBy: 'MERCHANT', receivedBy: 'MERCHANT' } : { chargedBy: 'PLATFORM', receivedBy: 'PLATFORM' },
      routing: routing ? { distanceMeters: routing.distanceMeters, durationSeconds: routing.durationSeconds, provider: routing.provider, mode: routing.usedMode, fallback: routing.fallback } : null,
      parcel: parcel
        ? {
            contentsCategory: parcel.contentsCategory as string,
            declaredValue: money(BigInt(parcel.declaredValueMinor as string), q.currency),
            insured: parcel.insured as boolean,
            liabilityCap: money(BigInt(parcel.liabilityCapMinor as string), q.currency),
            sizeClass: parcel.sizeClass as SizeClass,
            fragile: Boolean(parcel.fragile),
          }
        : null,
      ageRestricted: q.ageRestricted,
      expiresAt: iso(q.expiresAt),
      createdAt: iso(q.createdAt),
    };
  }

  /**
   * At order time a valid quote keeps its prices (never retroactive, §16.38);
   * only catalogue facts are re-checked: same product versions, still active
   * and in stock, store still accepting, service still on.
   */
  async catalogueStillValid(q: Quote, at: Date = new Date()): Promise<boolean> {
    if (!q.storeId) return true;
    const store = await this.prisma.store.findUnique({ where: { id: q.storeId }, include: { merchant: { select: { id: true, type: true, status: true, countryCode: true, displayName: true } }, hours: true, exceptions: true } });
    if (!store) return false;
    const tz = await this.catalogue.timeZoneOfCity(store.cityId);
    if (!this.catalogue.acceptingOrders(store, tz, at)) return false;
    const items = q.items as unknown as ItemSnapshot[];
    const products = await this.prisma.product.findMany({
      where: { id: { in: items.map((i) => i.productId) } },
      select: { id: true, version: true, status: true, moderationStatus: true, unpublishedAt: true, storeId: true },
    });
    const variants = await this.prisma.variant.findMany({
      where: { id: { in: items.map((i) => i.variantId).filter((v): v is string => Boolean(v)) } },
      select: { id: true, version: true, productId: true, trackInventory: true, inStock: true, stockQuantity: true, archivedAt: true },
    });
    const wanted = new Map<string, number>();
    for (const i of items) if (i.variantId) wanted.set(i.variantId, (wanted.get(i.variantId) ?? 0) + i.quantity);
    return items.every((i) => {
      const p = products.find((x) => x.id === i.productId);
      const v = variants.find((x) => x.id === i.variantId);
      return (
        p &&
        v &&
        v.productId === p.id &&
        p.version === i.productVersion &&
        v.version === i.variantVersion &&
        p.status === 'ACTIVE' &&
        (p.moderationStatus === 'NOT_REQUIRED' || p.moderationStatus === 'APPROVED') &&
        p.unpublishedAt === null &&
        canOrder(v, wanted.get(v.id) ?? i.quantity) &&
        p.storeId === q.storeId
      );
    });
  }

  // ───────────── building ─────────────

  private async build(customerId: string, input: QuoteInput, at: Date): Promise<Built> {
    const isParcel = input.type === 'PARCEL';
    if (isParcel) {
      if (input.fulfilmentMethod !== 'DELIVERY' || !input.pickup || !input.dropoff || !input.parcel || input.storeId || input.items.length > 0) {
        throw badRequest('QUOTE_REQUEST_INVALID');
      }
    } else if (!input.storeId || input.items.length === 0 || input.parcel || input.pickup) {
      throw badRequest('QUOTE_REQUEST_INVALID');
    }
    if (input.fulfilmentMethod === 'DELIVERY' && !input.dropoff) throw badRequest('QUOTE_REQUEST_INVALID');
    if (input.fulfilmentMethod !== 'DELIVERY' && input.dropoff) throw badRequest('QUOTE_REQUEST_INVALID');

    // Pickup point: the store, or the sender's address for parcels.
    let store: StoreRow | null = null;
    let pickup: AddressSnapshot;
    let cityId: string;
    if (!isParcel) {
      store = await this.catalogue.storeForOrder(input.storeId as string);
      if (ORDER_TYPE_OF_MERCHANT[store.merchant.type] !== input.type) throw badRequest('ORDER_TYPE_MISMATCH');
      const tz = await this.catalogue.timeZoneOfCity(store.cityId);
      if (!this.catalogue.acceptingOrders(store, tz, at)) throw conflict('STORE_CLOSED');
      if (input.fulfilmentMethod === 'DELIVERY' && !store.deliveryEnabled) throw badRequest('FULFILMENT_NOT_OFFERED');
      if (input.fulfilmentMethod === 'PICKUP' && !store.pickupEnabled) throw badRequest('FULFILMENT_NOT_OFFERED');
      cityId = store.cityId;
      const location = (await this.geo.storeLocations([store.id])).get(store.id) as LatLng;
      const zone = await this.zoneIn(location, cityId);
      pickup = {
        location,
        pinSource: null,
        landmark: store.landmark,
        quartier: store.quartier,
        details: store.addressText,
        contactName: store.name,
        contactPhone: store.phoneE164,
        zoneId: zone.id,
        zoneName: { fr: zone.nameFr, en: zone.nameEn },
        neighbourhoodId: (await this.geo.neighbourhoodAt(location, cityId))?.id ?? null,
        storeName: store.name,
      };
    } else {
      pickup = await this.snapshotAddress(customerId, input.pickup as z.infer<typeof AddressRef>, null);
      cityId = (await this.prisma.zone.findUniqueOrThrow({ where: { id: pickup.zoneId }, select: { cityId: true } })).cityId;
    }
    const city = await this.prisma.city.findUniqueOrThrow({ where: { id: cityId }, include: { country: true } });
    if (!city.enabled || !city.country.enabled) throw badRequest('OUT_OF_ZONE');
    const currency = city.country.currency;
    if (!isCurrencyCode(currency)) throw badRequest('CURRENCY_UNSUPPORTED');
    const dropoff = input.dropoff ? await this.snapshotAddress(customerId, input.dropoff, cityId) : null;

    // Service switches and readiness (§16.29).
    const avail = await this.readiness.check(input.type, input.fulfilmentMethod, { countryCode: city.countryCode, cityId, zoneIds: [pickup.zoneId, ...(dropoff ? [dropoff.zoneId] : [])] }, at);
    if (!avail.available) throw conflict('SERVICE_UNAVAILABLE', { reason: avail.reason, modulesOff: avail.modulesOff });
    await this.assertPaymentMethod(input, dropoff?.zoneId ?? pickup.zoneId, at);

    // Zones a store delivers to (§16.15 store page); empty = everywhere the service runs.
    if (store && dropoff && input.fulfilmentMethod === 'DELIVERY' && store.servedZoneIds.length > 0 && !store.servedZoneIds.includes(dropoff.zoneId)) throw badRequest('OUT_OF_DELIVERY_AREA');

    // Items with options (§16.3) — one store per order (§16.30).
    const { items, subtotalMinor, largestSize, weightGrams, ageRestricted } = store
      ? await this.snapshotItems(store, input, at)
      : { items: [], subtotalMinor: 0n, largestSize: input.parcel?.sizeClass ?? null, weightGrams: input.parcel?.weightGrams ?? null, ageRestricted: false };

    // Vehicle capacity (§16.28): refuse what no vehicle in service here can carry.
    const scope = { zoneId: pickup.zoneId };
    const load: Load = { sizeClass: largestSize, weightGrams, equipment: await this.capacity.equipmentFor(input.type, scope, at) };
    if (input.fulfilmentMethod === 'DELIVERY' && (await this.capacity.vehiclesFor(load, scope, at)).length === 0) {
      throw badRequest('NO_VEHICLE_FOR_ORDER', { sizeClass: largestSize, weightGrams });
    }
    if (ageRestricted && !input.ageConfirmed) throw badRequest('AGE_CONFIRMATION_REQUIRED');
    if (store?.minimumOrderMinor !== null && store?.minimumOrderMinor !== undefined && subtotalMinor < store.minimumOrderMinor) {
      throw badRequest('BELOW_STORE_MINIMUM', { minimum: money(store.minimumOrderMinor, currency) });
    }

    // Tip: deliveries only, 100 % to the rider (§16.8), within the typo guard.
    const tipMinor = BigInt(input.tipMinor);
    if (tipMinor < 0n) throw badRequest('TIP_INVALID');
    if (tipMinor > 0n) {
      if (input.fulfilmentMethod !== 'DELIVERY') throw badRequest('TIP_NOT_ALLOWED');
      const max = (await this.rules.get('money.tipMax', { cityId }, at)).value as { amountMinor: string };
      if (tipMinor > BigInt(max.amountMinor)) throw badRequest('TIP_TOO_HIGH', { max: money(BigInt(max.amountMinor), currency) });
    }

    // Route and neighbourhood price (§12.2, §16.16).
    const route = dropoff ? await this.routing.route(pickup.location, dropoff.location, DELIVERY_ROUTE_MODE, { countryCode: city.countryCode, cityId }) : null;
    const matrix = dropoff && pickup.neighbourhoodId && dropoff.neighbourhoodId ? await this.matrix.lookup(cityId, input.type, pickup.neighbourhoodId, dropoff.neighbourhoodId, at) : null;

    const prices = await this.pricing.resolveMany(
      PRICE_KEYS,
      { countryCode: city.countryCode, cityId, zoneId: pickup.zoneId, merchantType: store?.merchant.type ?? null, merchantId: store?.merchantId ?? null, storeId: store?.id ?? null, service: input.type },
      at,
    );
    const priceValues = Object.fromEntries([...prices.values()].map((r) => [r.key, r.value]));
    const parcel = input.parcel ? await this.parcelTerms(input.parcel, city.countryCode, priceValues['parcel.insurance'] as Record<string, unknown>) : null;

    const taxes = await this.prisma.countryTax.findMany({
      where: { countryCode: city.countryCode, effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }] },
      orderBy: { code: 'asc' },
    });
    const cashStep = input.paymentMethod === 'CASH' ? ((await this.rules.get('money.cashRoundingStep', { cityId }, at)).value as number) : null;

    const fees = computeFees({
      currency,
      service: input.type,
      fulfilmentMethod: input.fulfilmentMethod,
      isParcel,
      subtotalMinor,
      distanceMeters: route?.distanceMeters ?? null,
      largestSize,
      scheduled: false,
      tipMinor,
      parcel: parcel ? { declaredValueMinor: BigInt(parcel.declaredValueMinor as string), insured: parcel.insured as boolean } : null,
      paymentMethod: input.paymentMethod,
      cashRoundingStep: cashStep,
      neighbourhoodPriceMinor: matrix?.amountMinor ?? null,
      prices: priceValues,
      taxes: taxes.map((t) => ({ code: t.code, rateBps: t.rateBps, appliesTo: t.appliesTo, pricesIncludeTax: t.pricesIncludeTax, confirmed: t.confirmed })),
    });

    return {
      countryCode: city.countryCode,
      cityId,
      currency,
      store,
      items,
      pickup,
      dropoff,
      fees,
      route,
      matrix,
      prices,
      taxes: taxes.map((t) => ({ id: t.id, code: t.code, rateBps: t.rateBps, appliesTo: t.appliesTo, pricesIncludeTax: t.pricesIncludeTax, confirmed: t.confirmed })),
      parcel,
      ageRestricted,
      subtotalMinor,
      load,
    };
  }

  private async zoneIn(location: LatLng, cityId: string | null): Promise<ZoneRow> {
    const zone = await this.geo.operatingZoneAt(location, cityId ?? undefined);
    if (!zone) throw badRequest('OUT_OF_ZONE');
    return zone;
  }

  /** Address snapshot (§2A.6): pin, landmark, quartier, contact and zone, frozen on the quote and the order. */
  private async snapshotAddress(customerId: string, ref: z.infer<typeof AddressRef>, cityId: string | null): Promise<AddressSnapshot> {
    const a =
      'addressId' in ref
        ? await this.addresses.getOwned(customerId, ref.addressId)
        : { ...ref, pinSource: ref.pinSource, details: ref.details ?? null, contactPhone: ref.contactPhone };
    const zone = await this.zoneIn(a.location, cityId);
    let contactPhone = a.contactPhone;
    if (!('addressId' in ref)) {
      const country = await this.addresses.phoneCountryFor(zone, customerId);
      contactPhone = normalisePhone(a.contactPhone, country);
    }
    return {
      location: a.location,
      pinSource: a.pinSource,
      landmark: a.landmark,
      quartier: a.quartier,
      details: a.details ?? null,
      contactName: a.contactName,
      contactPhone,
      zoneId: zone.id,
      zoneName: { fr: zone.nameFr, en: zone.nameEn },
      neighbourhoodId: (await this.geo.neighbourhoodAt(a.location, zone.cityId))?.id ?? null,
    };
  }

  private async snapshotItems(store: StoreRow, input: QuoteInput, at: Date) {
    const ids = [...new Set(input.items.map((i) => i.productId))];
    const products = await this.prisma.product.findMany({
      where: { id: { in: ids } },
      include: { modifierGroups: { include: { modifiers: true } }, variants: { where: { archivedAt: null }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] } },
    });
    let subtotal = 0n;
    let largest = 0;
    let grams: number | null = null;
    let ageRestricted = false;
    // Same variant on several lines: the total wanted must be available (§16.15 no overselling).
    const wanted = new Map<string, number>();
    const items: ItemSnapshot[] = input.items.map((item) => {
      const p = products.find((x) => x.id === item.productId);
      if (!p) throw badRequest('PRODUCT_NOT_FOUND', { productId: item.productId });
      if (p.storeId !== store.id) throw badRequest('ONE_STORE_PER_ORDER');
      const visible = p.status === 'ACTIVE' && (p.moderationStatus === 'NOT_REQUIRED' || p.moderationStatus === 'APPROVED') && p.unpublishedAt === null;
      if (!visible) throw conflict('ITEM_UNAVAILABLE', { productId: p.id });
      // A product with options needs the chosen variant; a simple product uses its only variant.
      const v = item.variantId ? p.variants.find((x) => x.id === item.variantId) : p.variants.length === 1 ? p.variants[0] : undefined;
      if (!v) throw badRequest(item.variantId ? 'VARIANT_NOT_FOUND' : 'VARIANT_REQUIRED', { productId: p.id });
      const total = (wanted.get(v.id) ?? 0) + item.quantity;
      wanted.set(v.id, total);
      if (!canOrder(v, total)) throw conflict(v.trackInventory && v.stockQuantity > 0 ? 'NOT_ENOUGH_STOCK' : 'ITEM_UNAVAILABLE', { productId: p.id, variantId: v.id, ...(v.trackInventory ? { available: v.stockQuantity } : {}) });
      const options: ItemSnapshot['options'] = [];
      let unit = effectivePrice(v, at);
      for (const g of p.modifierGroups) {
        const chosen = g.modifiers.filter((m) => item.modifierIds.includes(m.id));
        if (chosen.length < g.minSelect || chosen.length > g.maxSelect) throw badRequest('MODIFIERS_INVALID', { productId: p.id, groupId: g.id });
        for (const m of chosen) {
          if (!m.inStock) throw conflict('ITEM_UNAVAILABLE', { productId: p.id, modifierId: m.id });
          unit += m.priceDeltaMinor;
          options.push({ group: { fr: g.nameFr, en: g.nameEn }, name: { fr: m.nameFr, en: m.nameEn }, priceDelta: money(m.priceDeltaMinor, p.currency) });
        }
      }
      const known = new Set(p.modifierGroups.flatMap((g) => g.modifiers.map((m) => m.id)));
      if (item.modifierIds.some((id) => !known.has(id))) throw badRequest('MODIFIERS_INVALID', { productId: p.id });
      if (unit < 0n) throw badRequest('MODIFIERS_INVALID', { productId: p.id });
      const line = unit * BigInt(item.quantity);
      subtotal += line;
      largest = Math.max(largest, SIZE_ORDER.indexOf(p.sizeClass));
      // Only known weights are added up (§16.28); a product without a weight counts as zero.
      if (p.weightGrams !== null) grams = (grams ?? 0) + p.weightGrams * item.quantity;
      ageRestricted ||= p.ageRestricted;
      const types = p.optionTypes as unknown as OptionType[];
      return {
        productId: p.id,
        variantId: v.id,
        variant: types.length ? { sku: v.sku, options: types.map((t) => ({ type: { fr: t.nameFr, en: t.nameEn }, value: (v.options as Record<string, string>)[t.key] ?? '' })) } : { sku: v.sku, options: [] },
        name: { fr: p.nameFr, en: p.nameEn },
        quantity: item.quantity,
        unitPrice: money(unit, p.currency),
        options,
        lineTotal: money(line, p.currency),
        ageRestricted: p.ageRestricted,
        productVersion: p.version,
        variantVersion: v.version,
      };
    });
    return { items, subtotalMinor: subtotal, largestSize: SIZE_ORDER[largest] as SizeClass, weightGrams: grams, ageRestricted };
  }

  /** §7.9: cash only when the customer goes to the merchant (or if cash on delivery is re-enabled); each method is its own module. */
  private async assertPaymentMethod(input: QuoteInput, zoneId: string, at: Date) {
    const module = { CASH: 'module.payCash', MTN_MOMO: 'module.payMtnMomo', ORANGE_MONEY: 'module.payOrangeMoney' }[input.paymentMethod];
    const [state, cod] = await Promise.all([this.rules.get(module, { zoneId }, at), this.rules.get('flag.cashOnDelivery', { zoneId }, at)]);
    if (state.value !== 'ON') throw badRequest('PAYMENT_METHOD_NOT_ALLOWED');
    if (input.paymentMethod === 'CASH' && input.fulfilmentMethod === 'DELIVERY' && cod.value !== true) throw badRequest('PAYMENT_METHOD_NOT_ALLOWED');
  }

  /** §16.44: declared contents and value, prohibited contents, insurance or liability cap. */
  private async parcelTerms(p: NonNullable<QuoteInput['parcel']>, countryCode: string, insurance: Record<string, unknown>) {
    const [allowed, prohibited] = await Promise.all([
      this.rules.get('orders.parcel.contentCategories', { countryCode }),
      this.rules.get('orders.parcel.prohibitedContents', { countryCode }),
    ]);
    if ((prohibited.value as string[]).includes(p.contentsCategory)) throw badRequest('PARCEL_CONTENTS_PROHIBITED');
    if (!(allowed.value as string[]).includes(p.contentsCategory)) throw badRequest('PARCEL_CATEGORY_INVALID');
    const declared = BigInt(p.declaredValueMinor);
    if (declared < 0n) throw badRequest('PRICE_INVALID', { field: 'parcel.declaredValueMinor' });
    const maxDeclared = BigInt(insurance.maxDeclaredValueMinor as string);
    if (declared > maxDeclared) throw badRequest('PARCEL_VALUE_TOO_HIGH', { max: maxDeclared.toString() });
    const cap = BigInt(insurance.liabilityCapMinor as string);
    const liability = p.insured ? declared : declared < cap ? declared : cap;
    return {
      contentsCategory: p.contentsCategory,
      description: p.description ?? null,
      declaredValueMinor: declared.toString(),
      insured: p.insured,
      liabilityCapMinor: liability.toString(),
      sizeClass: p.sizeClass,
      weightGrams: p.weightGrams ?? null,
      fragile: p.fragile,
      payer: p.payer,
      prohibitedAcknowledged: prohibited.value,
    };
  }
}

export type { OrderType };
