import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { badRequest, conflict, notFound } from '../common/errors';
import type { PartnerProductQuery, ProductInput, ProductListQuery, ProductUpdate, StockInput, VariantInput, VariantPriceInput, VariantUpdate } from '../contracts/schemas';
import { Prisma } from '../generated/prisma/client';
import { MediaService } from '../media/media.service';
import { isUniqueViolation } from '../orders/idempotency.service';
import { PrismaService } from '../prisma/prisma.service';
import type { Actor } from '../rules/rules.service';
import { RulesService } from '../rules/rules.service';
import { StockService } from './stock.service';
import { effectivePrice, isAvailable, MAX_OPTION_TYPES, MAX_PHOTOS, optionsKey, optionsMatch, saleActive, wasPriceGenuine, type OptionType } from './variants';

type Tx = Prisma.TransactionClient;
const DEFAULT_PAGE = 20; // not-a-rule: list page size (§12.1)
const PARTNER_PAGE = 50; // not-a-rule: list page size
const SKU_RANDOM_BYTES = 4; // not-a-rule: generated SKU length

export const productInclude = {
  modifierGroups: { orderBy: { position: 'asc' }, include: { modifiers: { orderBy: { position: 'asc' } } } },
  variants: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], include: { photo: true } },
  photos: { orderBy: { position: 'asc' }, include: { media: true } },
} satisfies Prisma.ProductInclude;

export type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;
type VariantRow = ProductRow['variants'][number];
type Audience = 'customer' | 'merchant';

const money = (amountMinor: bigint, currency: string) => ({ amountMinor: amountMinor.toString(), currency });

/** Customers only see active, approved, published products, and only approved photos (§16.15). */
export const customerProductWhere = {
  status: 'ACTIVE',
  moderationStatus: { in: ['NOT_REQUIRED', 'APPROVED'] },
  unpublishedAt: null,
} satisfies Prisma.ProductWhereInput;

/** A product with at least one variant that can be ordered now. */
export const orderableVariantWhere = {
  archivedAt: null,
  OR: [{ trackInventory: false, inStock: true }, { trackInventory: true, stockQuantity: { gt: 0 } }],
} satisfies Prisma.VariantWhereInput;

export function generateSku(): string {
  return `YT-${randomBytes(SKU_RANDOM_BYTES).toString('hex').toUpperCase()}`;
}

/**
 * Products, variants, photos, prices and stock for every merchant type
 * (§16.15). Used by the partner app and portal (merchant staff, checked per
 * store) and by platform staff.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly rules: RulesService,
    private readonly media: MediaService,
    private readonly stock: StockService,
  ) {}

  // ───────────── Presentation ─────────────

  /** Loads what presenting needs: price history of variants on sale and the country's "was" rule. */
  async presenter(products: ProductRow[], countryCode: string, audience: Audience, at: Date = new Date()) {
    const onSale = products.flatMap((p) => p.variants.filter((v) => v.salePriceMinor !== null).map((v) => v.id));
    const history = onSale.length ? await this.prisma.variantPriceHistory.findMany({ where: { variantId: { in: onSale } }, select: { variantId: true, priceMinor: true, createdAt: true } }) : [];
    const minDays = (await this.rules.get('catalogue.saleReferenceMinDays', { countryCode }, at)).value as number;
    const byVariant = new Map<string, typeof history>();
    for (const h of history) byVariant.set(h.variantId, [...(byVariant.get(h.variantId) ?? []), h]);
    return (p: ProductRow, opts: { hideUnavailable?: boolean } = {}) => this.present(p, audience, at, (v) => wasPriceGenuine(v, byVariant.get(v.id) ?? [], minDays), opts.hideUnavailable ?? false);
  }

  private presentMedia(m: { id: string; status: string } | null, audience: Audience) {
    if (!m) return null;
    if (audience === 'customer' && m.status !== 'APPROVED') return null;
    return this.media.present(m as never);
  }

  private presentVariant(v: VariantRow, audience: Audience, at: Date, genuine: (v: VariantRow) => boolean, types: OptionType[]) {
    const price = effectivePrice(v, at);
    const sale = saleActive(v, at);
    const base = {
      id: v.id,
      sku: v.sku,
      barcode: v.barcode,
      options: v.options as Record<string, string>,
      optionLabels: types.map((t) => ({ type: { fr: t.nameFr, en: t.nameEn }, value: (v.options as Record<string, string>)[t.key] ?? '' })),
      isDefault: v.isDefault,
      price: money(price, v.currency),
      regularPrice: money(v.priceMinor, v.currency),
      compareAt: sale && genuine(v) ? money(v.priceMinor, v.currency) : null,
      available: isAvailable(v),
      photo: this.presentMedia(v.photo, audience),
      version: v.version,
    };
    if (audience === 'customer') {
      const { optionLabels: _l, ...rest } = base;
      void _l;
      return rest;
    }
    const { optionLabels: _l, ...rest } = base;
    void _l;
    return {
      ...rest,
      sale: v.salePriceMinor !== null && v.saleStartsAt ? { price: money(v.salePriceMinor, v.currency), startsAt: v.saleStartsAt.toISOString(), endsAt: v.saleEndsAt?.toISOString() ?? null } : null,
      trackInventory: v.trackInventory,
      inStock: v.inStock,
      stockQuantity: v.stockQuantity,
      lowStockThreshold: v.lowStockThreshold,
      archived: v.archivedAt !== null,
    };
  }

  present(p: ProductRow, audience: Audience, at: Date, genuine: (v: VariantRow) => boolean, hideUnavailable: boolean) {
    const types = p.optionTypes as unknown as OptionType[];
    const live = p.variants.filter((v) => audience === 'merchant' || v.archivedAt === null);
    const shown = audience === 'customer' && hideUnavailable ? live.filter(isAvailable) : live;
    const available = live.filter(isAvailable);
    const priced = available.length > 0 ? available : live;
    const from = priced.reduce<bigint | null>((min, v) => {
      const e = effectivePrice(v, at);
      return min === null || e < min ? e : min;
    }, null);
    return {
      id: p.id,
      storeId: p.storeId,
      name: { fr: p.nameFr, en: p.nameEn },
      description: { fr: p.descriptionFr, en: p.descriptionEn },
      category: p.category,
      brand: p.brand,
      tags: p.tags,
      status: p.status,
      price: money(from ?? 0n, p.currency),
      inStock: available.length > 0,
      sizeClass: p.sizeClass,
      weightGrams: p.weightGrams,
      ageRestricted: p.ageRestricted,
      prescriptionRequired: p.prescriptionRequired,
      itemClass: p.itemClass,
      moderationStatus: p.moderationStatus,
      unpublished: p.unpublishedAt !== null,
      optionTypes: types.map((t) => ({ key: t.key, name: { fr: t.nameFr, en: t.nameEn } })),
      variants: shown.map((v) => this.presentVariant(v, audience, at, genuine, types)),
      photos: p.photos.map((ph) => this.presentMedia(ph.media, audience)).filter((m): m is NonNullable<typeof m> => m !== null),
      version: p.version,
      modifierGroups: p.modifierGroups.map((g) => ({
        id: g.id,
        name: { fr: g.nameFr, en: g.nameEn },
        minSelect: g.minSelect,
        maxSelect: g.maxSelect,
        modifiers: g.modifiers.map((m) => ({ id: m.id, name: { fr: m.nameFr, en: m.nameEn }, priceDelta: money(m.priceDeltaMinor, p.currency), inStock: m.inStock })),
      })),
    };
  }

  private async countryOfStore(storeId: string) {
    const s = await this.prisma.store.findUnique({ where: { id: storeId }, select: { id: true, hideOutOfStock: true, currency: true, verifiedAt: true, merchant: { select: { countryCode: true, type: true } } } });
    if (!s) throw notFound('STORE_NOT_FOUND');
    return s;
  }

  async storeOf(productId: string): Promise<string> {
    const p = await this.prisma.product.findUnique({ where: { id: productId }, select: { storeId: true } });
    if (!p) throw notFound('PRODUCT_NOT_FOUND');
    return p.storeId;
  }

  async presentOne(id: string, audience: Audience) {
    const p = await this.prisma.product.findUnique({ where: { id }, include: productInclude });
    if (!p) throw notFound('PRODUCT_NOT_FOUND');
    const store = await this.countryOfStore(p.storeId);
    return (await this.presenter([p], store.merchant.countryCode, audience))(p, { hideUnavailable: store.hideOutOfStock });
  }

  // ───────────── Customer browsing ─────────────

  /** Product page (§16.15): photo gallery and variant picker; only orderable combinations are selectable. */
  async customerProduct(id: string) {
    const p = await this.prisma.product.findFirst({
      where: { id, ...customerProductWhere, store: { archivedAt: null, merchant: { status: 'APPROVED' } } },
      include: productInclude,
    });
    if (!p) throw notFound('PRODUCT_NOT_FOUND');
    const store = await this.countryOfStore(p.storeId);
    const out = (await this.presenter([p], store.merchant.countryCode, 'customer'))(p, { hideUnavailable: store.hideOutOfStock });
    if (out.variants.length === 0) throw notFound('PRODUCT_NOT_FOUND');
    return out;
  }

  /**
   * A store's products for customers, with filters and sort (§16.15). Filtering
   * on the price in force (sales included) is done after loading one store's
   * active catalogue, which stays small for the pilot.
   */
  async customerList(storeId: string, q: z.infer<typeof ProductListQuery>, at: Date = new Date()) {
    const store = await this.countryOfStore(storeId);
    const rows = await this.prisma.product.findMany({
      where: {
        storeId,
        ...customerProductWhere,
        ...(q.category ? { category: q.category } : {}),
        ...(q.brand ? { brand: q.brand } : {}),
        ...(q.q ? { OR: [{ nameFr: { contains: q.q, mode: 'insensitive' } }, { nameEn: { contains: q.q, mode: 'insensitive' } }, { brand: { contains: q.q, mode: 'insensitive' } }, { tags: { has: q.q.toLowerCase() } }] } : {}),
      },
      include: productInclude,
    });
    const present = await this.presenter(rows, store.merchant.countryCode, 'customer', at);
    let items = rows.map((p) => present(p, { hideUnavailable: store.hideOutOfStock })).filter((p) => p.variants.length > 0);
    if (q.inStock === 'true') items = items.filter((p) => p.inStock);
    if (q.inStock === 'false') items = items.filter((p) => !p.inStock);
    if (q.minPrice !== undefined) items = items.filter((p) => BigInt(p.price.amountMinor) >= BigInt(q.minPrice as number));
    if (q.maxPrice !== undefined) items = items.filter((p) => BigInt(p.price.amountMinor) <= BigInt(q.maxPrice as number));
    const created = new Map(rows.map((r) => [r.id, r.createdAt.getTime()]));
    const cmpPrice = (a: (typeof items)[number], b: (typeof items)[number]) => {
      const d = BigInt(a.price.amountMinor) - BigInt(b.price.amountMinor);
      return d < 0n ? -1 : d > 0n ? 1 : 0;
    };
    items.sort((a, b) => {
      switch (q.sort) {
        case 'price_asc':
          return cmpPrice(a, b);
        case 'price_desc':
          return cmpPrice(b, a);
        case 'newest':
          return (created.get(b.id) ?? 0) - (created.get(a.id) ?? 0);
        default:
          return a.name.fr.localeCompare(b.name.fr, 'fr');
      }
    });
    const start = q.cursor ?? 0;
    const take = q.limit ?? DEFAULT_PAGE;
    const facets = {
      categories: [...new Set(rows.map((r) => r.category).filter((c): c is string => Boolean(c)))].sort(),
      brands: [...new Set(rows.map((r) => r.brand).filter((c): c is string => Boolean(c)))].sort(),
    };
    return { items: items.slice(start, start + take), nextCursor: start + take < items.length ? start + take : null, facets };
  }

  // ───────────── Merchant listing ─────────────

  async partnerList(storeId: string, q: z.infer<typeof PartnerProductQuery>) {
    const store = await this.countryOfStore(storeId);
    const where: Prisma.ProductWhereInput = {
      storeId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(q.q
        ? { OR: [{ nameFr: { contains: q.q, mode: 'insensitive' } }, { nameEn: { contains: q.q, mode: 'insensitive' } }, { brand: { contains: q.q, mode: 'insensitive' } }, { variants: { some: { OR: [{ sku: { contains: q.q, mode: 'insensitive' } }, { barcode: q.q }] } } }] }
        : {}),
      ...(q.lowStock === 'true' ? { variants: { some: { alerts: { some: { resolvedAt: null } } } } } : {}),
    };
    const take = q.limit ?? PARTNER_PAGE;
    const skip = q.cursor ?? 0;
    const [total, rows] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({ where, include: productInclude, orderBy: [{ position: 'asc' }, { nameFr: 'asc' }, { id: 'asc' }], skip, take }),
    ]);
    const present = await this.presenter(rows, store.merchant.countryCode, 'merchant');
    return { items: rows.map((p) => present(p)), nextCursor: skip + take < total ? skip + take : null, total };
  }

  /** Barcode or SKU lookup (camera scan in the partner app). */
  async lookup(storeId: string, code: string) {
    const v = await this.prisma.variant.findFirst({ where: { storeId, archivedAt: null, OR: [{ barcode: code }, { sku: code }] }, select: { productId: true, id: true } });
    if (!v) throw notFound('VARIANT_NOT_FOUND');
    return { variantId: v.id, product: await this.presentOne(v.productId, 'merchant') };
  }

  // ───────────── Rules: prohibited / restricted items ─────────────

  async classRules(countryCode: string, itemClass: string | null | undefined) {
    if (!itemClass) return { restricted: false, ageRestricted: false };
    const [prohibited, restricted, age] = await Promise.all([
      this.rules.get('catalogue.prohibitedItems', { countryCode }),
      this.rules.get('catalogue.restrictedItems', { countryCode }),
      this.rules.get('catalogue.ageRestrictedItems', { countryCode }),
    ]);
    if ((prohibited.value as string[]).includes(itemClass)) throw badRequest('ITEM_PROHIBITED', { itemClass });
    const def = this.rules.definition('catalogue.restrictedItems') as { options?: readonly string[] };
    if (def.options && !def.options.includes(itemClass)) throw badRequest('ITEM_CLASS_UNKNOWN', { itemClass });
    return { restricted: (restricted.value as string[]).includes(itemClass), ageRestricted: (age.value as string[]).includes(itemClass) };
  }

  // ───────────── Variants: checks shared by create, add and import ─────────────

  checkOptionTypes(types: OptionType[]) {
    if (types.length > MAX_OPTION_TYPES) throw badRequest('VARIANT_OPTIONS_INVALID');
    if (new Set(types.map((t) => t.key)).size !== types.length) throw badRequest('VARIANT_OPTIONS_INVALID');
  }

  saleData(input: { priceMinor: string; salePriceMinor?: string | null; saleStartsAt?: string | null; saleEndsAt?: string | null }) {
    const price = BigInt(input.priceMinor);
    if (price < 0n) throw badRequest('PRICE_INVALID', { field: 'priceMinor' });
    if (input.salePriceMinor === null || input.salePriceMinor === undefined) return { priceMinor: price, salePriceMinor: null, saleStartsAt: null, saleEndsAt: null };
    const sale = BigInt(input.salePriceMinor);
    const starts = input.saleStartsAt ? new Date(input.saleStartsAt) : null;
    const ends = input.saleEndsAt ? new Date(input.saleEndsAt) : null;
    if (sale < 0n || sale >= price) throw badRequest('SALE_PRICE_INVALID');
    if (!starts || (ends && ends <= starts)) throw badRequest('SALE_DATES_INVALID');
    return { priceMinor: price, salePriceMinor: sale, saleStartsAt: starts, saleEndsAt: ends };
  }

  async createVariant(
    tx: Tx,
    product: { id: string; storeId: string; currency: string; optionTypes: OptionType[] },
    input: z.infer<typeof VariantInput>,
    opts: { isDefault: boolean; position: number; actor: Actor; reason: string },
  ) {
    const options = input.options ?? {};
    if (product.optionTypes.length === 0 ? Object.keys(options).length > 0 : !optionsMatch(product.optionTypes, options)) throw badRequest('VARIANT_OPTIONS_INVALID');
    if (input.initialStock !== undefined && input.initialStock > 0 && !input.trackInventory) throw badRequest('STOCK_NOT_TRACKED');
    const prices = this.saleData(input);
    const trimmed = Object.fromEntries(Object.entries(options).map(([k, v]) => [k, v.trim()]));
    let v;
    try {
      v = await tx.variant.create({
        data: {
          productId: product.id,
          storeId: product.storeId,
          sku: input.sku ?? generateSku(),
          barcode: input.barcode ?? null,
          options: trimmed,
          optionsKey: optionsKey(trimmed),
          ...prices,
          currency: product.currency,
          photoId: input.photoId ?? null,
          trackInventory: input.trackInventory,
          inStock: input.inStock,
          lowStockThreshold: input.lowStockThreshold ?? null,
          isDefault: opts.isDefault,
          position: opts.position,
        },
      });
    } catch (e) {
      throw this.uniqueError(e);
    }
    await tx.variantPriceHistory.create({ data: { variantId: v.id, ...prices, actorId: opts.actor.id, reason: opts.reason } });
    if (input.initialStock) await this.stock.apply(tx, { variantId: v.id, kind: 'RECEIVED', units: input.initialStock, reason: 'initial stock', actorId: opts.actor.id });
    else if (v.lowStockThreshold !== null) await this.stock.refreshAlert(tx, v.id);
    return v;
  }

  private uniqueError(e: unknown) {
    if (!isUniqueViolation(e)) return e;
    const target = JSON.stringify((e as { meta?: unknown }).meta ?? {});
    if (target.includes('sku')) return conflict('SKU_TAKEN');
    if (target.includes('barcode')) return conflict('BARCODE_TAKEN');
    if (target.includes('optionsKey')) return conflict('VARIANT_EXISTS');
    return conflict('VARIANT_EXISTS');
  }

  private async setPhotosTx(tx: Tx, productId: string, storeId: string, photoIds: string[]) {
    if (photoIds.length > MAX_PHOTOS) throw badRequest('TOO_MANY_PHOTOS', { max: MAX_PHOTOS });
    if (new Set(photoIds).size !== photoIds.length) throw badRequest('MEDIA_NOT_FOUND');
    await this.media.assertUsable(storeId, photoIds);
    await tx.productPhoto.deleteMany({ where: { productId } });
    if (photoIds.length) await tx.productPhoto.createMany({ data: photoIds.map((mediaId, position) => ({ productId, mediaId, position })) });
  }

  // ───────────── Products ─────────────

  async create(storeId: string, input: z.infer<typeof ProductInput>, actor: Actor) {
    const store = await this.countryOfStore(storeId);
    if (input.prescriptionRequired && store.merchant.type !== 'PHARMACY') throw badRequest('PRESCRIPTION_PHARMACY_ONLY');
    const cls = await this.classRules(store.merchant.countryCode, input.itemClass);
    const types: OptionType[] = input.optionTypes;
    this.checkOptionTypes(types);
    const variants = input.variants ?? (input.priceMinor !== undefined ? [{ priceMinor: input.priceMinor, inStock: input.inStock, options: {}, trackInventory: false }] : []);
    if (variants.length === 0) throw badRequest('PRICE_REQUIRED');
    if (types.length === 0 && variants.length > 1) throw badRequest('VARIANT_OPTIONS_INVALID');
    for (const v of variants) if (v.photoId) await this.media.assertUsable(storeId, [v.photoId]);
    const { modifierGroups, variants: _v, priceMinor: _p, inStock: _i, photoIds, optionTypes: _t, ...rest } = input;
    void _v;
    void _p;
    void _i;
    void _t;
    const id = await this.prisma.$transaction(async (tx) => {
      const p = await tx.product.create({
        data: {
          ...rest,
          storeId,
          currency: store.currency,
          optionTypes: types as unknown as Prisma.InputJsonValue,
          ageRestricted: input.ageRestricted || cls.ageRestricted,
          moderationStatus: cls.restricted ? 'PENDING' : 'NOT_REQUIRED',
          modifierGroups: { create: this.modifierData(modifierGroups) },
        },
      });
      for (const [i, v] of variants.entries()) {
        await this.createVariant(tx, { id: p.id, storeId, currency: store.currency, optionTypes: types }, VariantDefaults(v), { isDefault: i === 0, position: i, actor, reason: 'created' });
      }
      await this.setPhotosTx(tx, p.id, storeId, photoIds);
      await this.audit.record({ actorId: actor.id, action: 'product.created', targetType: 'product', targetId: p.id, after: { ...rest, variants: variants.length, itemClass: input.itemClass ?? null }, reason: 'created', ip: actor.ip }, tx);
      return p.id;
    });
    return this.presentOne(id, 'merchant');
  }

  modifierData(groups: z.infer<typeof ProductInput>['modifierGroups']) {
    return groups.map((g, i) => {
      if (g.maxSelect < g.minSelect || g.minSelect > g.modifiers.length) throw badRequest('MODIFIER_GROUP_INVALID', { index: i });
      return {
        nameFr: g.nameFr,
        nameEn: g.nameEn,
        minSelect: g.minSelect,
        maxSelect: g.maxSelect,
        position: i,
        modifiers: { create: g.modifiers.map((m, j) => ({ nameFr: m.nameFr, nameEn: m.nameEn, priceDeltaMinor: BigInt(m.priceDeltaMinor), inStock: m.inStock, position: j })) },
      };
    });
  }

  /**
   * Every change bumps `version`, so a quote built on the old version is refused
   * at order time (§16.7). A restricted product whose content changes goes back
   * to moderation, so an approved listing cannot be swapped for something else.
   */
  async update(id: string, input: z.infer<typeof ProductUpdate>, actor: Actor) {
    const before = await this.prisma.product.findUnique({ where: { id }, include: { ...productInclude, store: { select: { merchant: { select: { countryCode: true, type: true } } } } } });
    if (!before) throw notFound('PRODUCT_NOT_FOUND');
    if (input.prescriptionRequired && before.store.merchant.type !== 'PHARMACY') throw badRequest('PRESCRIPTION_PHARMACY_ONLY');
    const itemClass = input.itemClass !== undefined ? input.itemClass : before.itemClass;
    const cls = await this.classRules(before.store.merchant.countryCode, itemClass);
    const { modifierGroups, priceMinor, inStock, ...rest } = input;
    const simple = (before.optionTypes as unknown as OptionType[]).length === 0 && before.variants.length === 1;
    if ((priceMinor !== undefined || inStock !== undefined) && !simple) throw badRequest('USE_VARIANT_ENDPOINTS');
    const contentChanged = ['nameFr', 'nameEn', 'descriptionFr', 'descriptionEn', 'itemClass', 'category', 'brand'].some((k) => (rest as Record<string, unknown>)[k] !== undefined && (rest as Record<string, unknown>)[k] !== (before as Record<string, unknown>)[k]);
    const moderationStatus = !cls.restricted ? 'NOT_REQUIRED' : before.moderationStatus === 'APPROVED' && !contentChanged ? 'APPROVED' : 'PENDING';
    await this.prisma.$transaction(async (tx) => {
      if (modifierGroups) await tx.modifierGroup.deleteMany({ where: { productId: id } });
      await tx.product.update({
        where: { id },
        data: {
          ...rest,
          ageRestricted: (rest.ageRestricted ?? before.ageRestricted) || cls.ageRestricted,
          moderationStatus,
          ...(moderationStatus !== before.moderationStatus || contentChanged ? { moderationNote: null } : {}),
          ...(modifierGroups ? { modifierGroups: { create: this.modifierData(modifierGroups) } } : {}),
          version: { increment: 1 },
        },
      });
      const def = before.variants[0];
      if (simple && def && priceMinor !== undefined && BigInt(priceMinor) !== def.priceMinor) {
        if (BigInt(priceMinor) < 0n) throw badRequest('PRICE_INVALID', { field: 'priceMinor' });
        if (def.salePriceMinor !== null && def.salePriceMinor >= BigInt(priceMinor)) throw badRequest('SALE_PRICE_INVALID');
        await tx.variant.update({ where: { id: def.id }, data: { priceMinor: BigInt(priceMinor), version: { increment: 1 } } });
        await tx.variantPriceHistory.create({ data: { variantId: def.id, priceMinor: BigInt(priceMinor), salePriceMinor: def.salePriceMinor, saleStartsAt: def.saleStartsAt, saleEndsAt: def.saleEndsAt, actorId: actor.id, reason: 'product updated' } });
      }
      if (simple && def && inStock !== undefined && inStock !== def.inStock) await tx.variant.update({ where: { id: def.id }, data: { inStock, version: { increment: 1 } } });
      await this.audit.record({ actorId: actor.id, action: 'product.updated', targetType: 'product', targetId: id, before: { status: before.status, moderationStatus: before.moderationStatus }, after: input, reason: 'updated', ip: actor.ip }, tx);
    });
    return this.presentOne(id, 'merchant');
  }

  async setPhotos(id: string, photoIds: string[], actor: Actor) {
    const p = await this.prisma.product.findUnique({ where: { id }, select: { storeId: true } });
    if (!p) throw notFound('PRODUCT_NOT_FOUND');
    await this.prisma.$transaction(async (tx) => {
      await this.setPhotosTx(tx, id, p.storeId, photoIds);
      await this.audit.record({ actorId: actor.id, action: 'product.photos_set', targetType: 'product', targetId: id, after: { photoIds }, reason: 'photos', ip: actor.ip }, tx);
    });
    return this.presentOne(id, 'merchant');
  }

  /** Copy as a DRAFT with new SKUs, no barcodes and no stock. */
  async duplicate(id: string, actor: Actor) {
    const p = await this.prisma.product.findUnique({ where: { id }, include: productInclude });
    if (!p) throw notFound('PRODUCT_NOT_FOUND');
    const copyId = await this.prisma.$transaction(async (tx) => {
      const copy = await tx.product.create({
        data: {
          storeId: p.storeId,
          nameFr: p.nameFr,
          nameEn: p.nameEn,
          descriptionFr: p.descriptionFr,
          descriptionEn: p.descriptionEn,
          category: p.category,
          brand: p.brand,
          tags: p.tags,
          status: 'DRAFT',
          currency: p.currency,
          optionTypes: p.optionTypes as Prisma.InputJsonValue,
          sizeClass: p.sizeClass,
          weightGrams: p.weightGrams,
          ageRestricted: p.ageRestricted,
          prescriptionRequired: p.prescriptionRequired,
          itemClass: p.itemClass,
          moderationStatus: p.moderationStatus === 'NOT_REQUIRED' ? 'NOT_REQUIRED' : 'PENDING',
          prepMinutes: p.prepMinutes,
          modifierGroups: {
            create: p.modifierGroups.map((g) => ({
              nameFr: g.nameFr,
              nameEn: g.nameEn,
              minSelect: g.minSelect,
              maxSelect: g.maxSelect,
              position: g.position,
              modifiers: { create: g.modifiers.map((m) => ({ nameFr: m.nameFr, nameEn: m.nameEn, priceDeltaMinor: m.priceDeltaMinor, inStock: m.inStock, position: m.position })) },
            })),
          },
        },
      });
      for (const v of p.variants.filter((x) => x.archivedAt === null)) {
        await this.createVariant(
          tx,
          { id: copy.id, storeId: p.storeId, currency: p.currency, optionTypes: p.optionTypes as unknown as OptionType[] },
          {
            options: v.options as Record<string, string>,
            priceMinor: v.priceMinor.toString(),
            trackInventory: v.trackInventory,
            inStock: v.inStock,
            lowStockThreshold: v.lowStockThreshold,
            photoId: v.photoId,
          },
          { isDefault: v.isDefault, position: v.position, actor, reason: `duplicated from ${p.id}` },
        );
      }
      await this.setPhotosTx(tx, copy.id, p.storeId, p.photos.map((ph) => ph.mediaId));
      await this.audit.record({ actorId: actor.id, action: 'product.duplicated', targetType: 'product', targetId: copy.id, after: { from: p.id }, reason: 'duplicated', ip: actor.ip }, tx);
      return copy.id;
    });
    return this.presentOne(copyId, 'merchant');
  }

  /** Delete only if never ordered and no stock history; otherwise archive (§16.15). */
  async remove(id: string, actor: Actor) {
    await this.prisma.$transaction(async (tx) => {
      const p = await tx.product.findUnique({ where: { id }, include: { variants: { select: { id: true } } } });
      if (!p) throw notFound('PRODUCT_NOT_FOUND');
      const vids = p.variants.map((v) => v.id);
      const [ordered, moved, reported] = await Promise.all([
        tx.orderItem.count({ where: { productId: id } }),
        tx.stockMovement.count({ where: { variantId: { in: vids } } }),
        tx.productReport.count({ where: { productId: id } }),
      ]);
      if (ordered + moved + reported > 0) throw conflict('PRODUCT_HAS_HISTORY');
      await tx.stockAlert.deleteMany({ where: { variantId: { in: vids } } });
      await tx.product.delete({ where: { id } });
      await this.audit.record({ actorId: actor.id, action: 'product.deleted', targetType: 'product', targetId: id, before: { nameFr: p.nameFr, nameEn: p.nameEn }, reason: 'deleted', ip: actor.ip }, tx);
    });
  }

  // ───────────── Variants ─────────────

  async addVariant(productId: string, input: z.infer<typeof VariantInput>, actor: Actor) {
    const p = await this.prisma.product.findUnique({ where: { id: productId }, include: { variants: { select: { id: true, position: true } } } });
    if (!p) throw notFound('PRODUCT_NOT_FOUND');
    const types = p.optionTypes as unknown as OptionType[];
    if (types.length === 0) throw badRequest('VARIANT_OPTIONS_INVALID');
    if (input.photoId) await this.media.assertUsable(p.storeId, [input.photoId]);
    await this.prisma.$transaction(async (tx) => {
      const v = await this.createVariant(tx, { id: p.id, storeId: p.storeId, currency: p.currency, optionTypes: types }, input, {
        isDefault: false,
        position: Math.max(-1, ...p.variants.map((x) => x.position)) + 1,
        actor,
        reason: 'variant added',
      });
      await tx.product.update({ where: { id: productId }, data: { version: { increment: 1 } } });
      await this.audit.record({ actorId: actor.id, action: 'variant.created', targetType: 'variant', targetId: v.id, after: { productId, options: input.options, priceMinor: input.priceMinor }, reason: 'variant added', ip: actor.ip }, tx);
    });
    return this.presentOne(productId, 'merchant');
  }

  async updateVariant(id: string, input: z.infer<typeof VariantUpdate>, actor: Actor) {
    const v = await this.prisma.variant.findUnique({ where: { id }, include: { product: { select: { optionTypes: true, variants: { where: { archivedAt: null }, select: { id: true } } } } } });
    if (!v) throw notFound('VARIANT_NOT_FOUND');
    const types = v.product.optionTypes as unknown as OptionType[];
    const { archived, options, ...rest } = input;
    if (options && (types.length === 0 ? Object.keys(options).length > 0 : !optionsMatch(types, options))) throw badRequest('VARIANT_OPTIONS_INVALID');
    if (input.photoId) await this.media.assertUsable(v.storeId, [input.photoId]);
    if (archived === true && v.archivedAt === null && v.product.variants.length <= 1) throw badRequest('LAST_VARIANT');
    await this.prisma.$transaction(async (tx) => {
      try {
        await tx.variant.update({
          where: { id },
          data: {
            ...rest,
            ...(options ? { options, optionsKey: optionsKey(options) } : {}),
            ...(archived === undefined ? {} : { archivedAt: archived ? (v.archivedAt ?? new Date()) : null }),
            version: { increment: 1 },
          },
        });
      } catch (e) {
        throw this.uniqueError(e);
      }
      if (archived === true) await this.stock.refreshAlert(tx, id);
      if (input.lowStockThreshold !== undefined) await this.stock.refreshAlert(tx, id);
      await tx.product.update({ where: { id: v.productId }, data: { version: { increment: 1 } } });
      await this.audit.record({ actorId: actor.id, action: 'variant.updated', targetType: 'variant', targetId: id, after: input, reason: 'updated', ip: actor.ip }, tx);
    });
    return this.presentOne(v.productId, 'merchant');
  }

  /** Price and sale price with dates (§16.15). Every change is kept in the price history. */
  async setPrice(id: string, input: z.infer<typeof VariantPriceInput>, actor: Actor) {
    const v = await this.prisma.variant.findUnique({ where: { id } });
    if (!v) throw notFound('VARIANT_NOT_FOUND');
    const prices = this.saleData(input);
    await this.prisma.$transaction(async (tx) => {
      await tx.variant.update({ where: { id }, data: { ...prices, version: { increment: 1 } } });
      await tx.variantPriceHistory.create({ data: { variantId: id, ...prices, actorId: actor.id, reason: input.reason } });
      await this.audit.record(
        { actorId: actor.id, action: 'variant.price_set', targetType: 'variant', targetId: id, before: { priceMinor: v.priceMinor.toString(), salePriceMinor: v.salePriceMinor?.toString() ?? null }, after: input, reason: input.reason, ip: actor.ip },
        tx,
      );
    });
    return this.presentOne(v.productId, 'merchant');
  }

  async priceHistory(id: string) {
    const rows = await this.prisma.variantPriceHistory.findMany({ where: { variantId: id }, orderBy: { createdAt: 'desc' }, include: { variant: { select: { currency: true } } } });
    return rows.map((h) => ({
      id: h.id,
      price: money(h.priceMinor, h.variant.currency),
      salePrice: h.salePriceMinor === null ? null : money(h.salePriceMinor, h.variant.currency),
      saleStartsAt: h.saleStartsAt?.toISOString() ?? null,
      saleEndsAt: h.saleEndsAt?.toISOString() ?? null,
      actorId: h.actorId,
      reason: h.reason,
      createdAt: h.createdAt.toISOString(),
    }));
  }

  /** Untracked variants: the simple in-stock / out-of-stock toggle. */
  async setAvailability(id: string, inStock: boolean, actor: Actor) {
    const v = await this.prisma.variant.findUnique({ where: { id } });
    if (!v) throw notFound('VARIANT_NOT_FOUND');
    if (v.trackInventory) throw badRequest('STOCK_TRACKED');
    await this.prisma.$transaction(async (tx) => {
      await tx.variant.update({ where: { id }, data: { inStock, version: { increment: 1 } } });
      await this.audit.record({ actorId: actor.id, action: 'variant.availability_set', targetType: 'variant', targetId: id, before: { inStock: v.inStock }, after: { inStock }, reason: inStock ? 'back in stock' : 'out of stock', ip: actor.ip }, tx);
    });
    return this.presentOne(v.productId, 'merchant');
  }

  async moveStock(id: string, input: z.infer<typeof StockInput>, actor: Actor) {
    const v = await this.prisma.variant.findUnique({ where: { id }, select: { productId: true } });
    if (!v) throw notFound('VARIANT_NOT_FOUND');
    await this.prisma.$transaction(async (tx) => {
      if (input.kind === 'COUNT') await this.stock.setCount(tx, id, input.quantity, input.reason, actor.id);
      else if (input.kind === 'ADJUSTED') await this.stock.apply(tx, { variantId: id, kind: 'ADJUSTED', units: Math.abs(input.delta), delta: input.delta, reason: input.reason, actorId: actor.id });
      else await this.stock.apply(tx, { variantId: id, kind: input.kind, units: input.units, reason: input.reason ?? null, actorId: actor.id });
    });
    return this.presentOne(v.productId, 'merchant');
  }

  async movements(id: string, take: number) {
    const rows = await this.prisma.stockMovement.findMany({ where: { variantId: id }, orderBy: { createdAt: 'desc' }, take });
    return rows.map((m) => ({ id: m.id, kind: m.kind, delta: m.delta, units: m.units, reason: m.reason, orderId: m.orderId, actorId: m.actorId, createdAt: m.createdAt.toISOString() }));
  }

  async alerts(storeId: string) {
    const rows = await this.prisma.stockAlert.findMany({ where: { storeId, resolvedAt: null }, orderBy: { createdAt: 'desc' }, include: { variant: { select: { sku: true, options: true, productId: true, product: { select: { nameFr: true, nameEn: true } } } } } });
    return rows.map((a) => ({
      id: a.id,
      variantId: a.variantId,
      productId: a.variant.productId,
      productName: { fr: a.variant.product.nameFr, en: a.variant.product.nameEn },
      sku: a.variant.sku,
      options: a.variant.options as Record<string, string>,
      quantity: a.quantity,
      threshold: a.threshold,
      createdAt: a.createdAt.toISOString(),
    }));
  }
}

/** Fills VariantInput defaults for internally built inputs. */
function VariantDefaults(v: Partial<z.infer<typeof VariantInput>> & { priceMinor: string }): z.infer<typeof VariantInput> {
  return { options: {}, trackInventory: false, inStock: true, ...v };
}
