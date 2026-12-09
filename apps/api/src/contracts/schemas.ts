import { z } from 'zod';

/**
 * API contracts (§16.51): request and response shapes shared by the
 * controllers (request parsing) and the OpenAPI document (generated client).
 * Request bounds below are input formats, not business rules.
 */

const minor = z.string().regex(/^-?\d+$/, 'integer minor units as a string');
export const Money = z.object({ amountMinor: minor, currency: z.string().length(3) }).meta({ id: 'Money' });
export const I18nName = z.object({ fr: z.string(), en: z.string() }).meta({ id: 'I18nName' });
export const LatLng = z
  .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
  .meta({ id: 'LatLng' });
export const Id = z.uuid();

/**
 * A PATCH body: every field optional and no defaults. zod 4's `.partial()`
 * keeps field defaults, so a partial update would silently reset fields the
 * caller did not send (e.g. a product's status back to DRAFT).
 */
export function patchOf<S extends z.ZodRawShape>(schema: z.ZodObject<S>) {
  const shape: Record<string, z.ZodType> = {};
  for (const [k, v] of Object.entries(schema.shape)) shape[k] = ((v instanceof z.ZodDefault ? v.unwrap() : v) as z.ZodType).optional();
  return z.object(shape) as unknown as z.ZodObject<{ [K in keyof S]: z.ZodOptional<S[K] extends z.ZodDefault<infer I> ? I : S[K]> }>;
}
export const Cursor = z.string().max(200);

export const ErrorBody = z
  .object({ statusCode: z.number().int(), code: z.string(), message: z.string() })
  .loose()
  .meta({ id: 'Error', description: 'Stable `code`; apps translate errors.<code> (§12.5).' });

export const ORDER_TYPES = ['FOOD', 'GROCERY', 'SHOP', 'PHARMACY', 'PARCEL'] as const;
export const MERCHANT_TYPES = ['RESTAURANT', 'GROCERY', 'SHOP', 'PHARMACY'] as const;
export const FULFILMENT_METHODS = ['DELIVERY', 'PICKUP', 'DINE_IN'] as const;
export const STORE_STATUSES = ['OPEN', 'BUSY', 'PAUSED', 'CLOSED'] as const;
export const SIZE_CLASSES = ['SMALL', 'MEDIUM', 'LARGE', 'BULKY'] as const;
export const FAULTS = ['CUSTOMER', 'MERCHANT', 'RIDER', 'PLATFORM', 'NONE'] as const;
export const PRODUCT_STATUSES = ['DRAFT', 'ACTIVE', 'ARCHIVED'] as const;
export const PAYMENT_METHODS = ['CASH', 'MTN_MOMO', 'ORANGE_MONEY'] as const;
export const FULFILMENT_STATUSES = ['CREATED', 'PLACED', 'MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP', 'DELIVERED', 'COLLECTED', 'CANCELLED', 'FAILED'] as const;
export const PAYMENT_STATUSES = ['UNPAID', 'PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED'] as const;
export const ASSIGNMENT_STATUSES = ['UNASSIGNED', 'OFFERED', 'ASSIGNED', 'EXPIRED', 'RELEASED'] as const;
export const PRESCRIPTION_STATUSES = ['NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export const MACHINES = ['FULFILMENT', 'PAYMENT', 'ASSIGNMENT', 'PRESCRIPTION'] as const;
export const ACTOR_TYPES = ['CUSTOMER', 'MERCHANT', 'PHARMACIST', 'RIDER', 'SUPPORT', 'SYSTEM'] as const;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional().nullable();

// ───────────── Catalogue ─────────────

export const Modifier = z
  .object({ id: Id, name: I18nName, priceDelta: Money, inStock: z.boolean() })
  .meta({ id: 'Modifier' });
export const ModifierGroup = z
  .object({ id: Id, name: I18nName, minSelect: z.number().int(), maxSelect: z.number().int(), modifiers: z.array(Modifier) })
  .meta({ id: 'ModifierGroup' });
export const MODERATION_STATUSES = ['NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export const Media = z
  .object({
    id: Id,
    status: z.enum(MODERATION_STATUSES),
    width: z.number().int(),
    height: z.number().int(),
    urls: z.object({ thumb: z.string(), medium: z.string(), large: z.string() }),
    rejectReason: z.string().nullable(),
  })
  .meta({ id: 'Media' });
export const OptionType = z.object({ key: z.string(), name: I18nName }).meta({ id: 'OptionType' });
export const Variant = z
  .object({
    id: Id,
    sku: z.string(),
    barcode: z.string().nullable(),
    /** { size: "M", colour: "Rouge" }; {} for a simple product. */
    options: z.record(z.string(), z.string()),
    isDefault: z.boolean(),
    /** Price the customer pays now (sale price while a sale runs). */
    price: Money,
    regularPrice: Money,
    /** "Was" price, shown only when the regular price was genuinely in effect before the sale (§16.15). */
    compareAt: Money.nullable(),
    available: z.boolean(),
    photo: Media.nullable(),
    version: z.number().int(),
    /** Merchant and admin views only. */
    sale: z.object({ price: Money, startsAt: z.iso.datetime(), endsAt: z.iso.datetime().nullable() }).nullable().optional(),
    trackInventory: z.boolean().optional(),
    inStock: z.boolean().optional(),
    stockQuantity: z.number().int().optional(),
    lowStockThreshold: z.number().int().nullable().optional(),
    archived: z.boolean().optional(),
  })
  .meta({ id: 'Variant' });
export const Product = z
  .object({
    id: Id,
    storeId: Id,
    name: I18nName,
    description: z.object({ fr: z.string().nullable(), en: z.string().nullable() }),
    category: z.string().nullable(),
    brand: z.string().nullable(),
    tags: z.array(z.string()),
    status: z.enum(PRODUCT_STATUSES),
    /** Lowest price among available variants ("from"), or the default variant's price. */
    price: Money,
    /** At least one variant can be ordered. */
    inStock: z.boolean(),
    sizeClass: z.enum(SIZE_CLASSES),
    weightGrams: z.number().int().nullable(),
    ageRestricted: z.boolean(),
    prescriptionRequired: z.boolean(),
    itemClass: z.string().nullable(),
    moderationStatus: z.enum(MODERATION_STATUSES),
    unpublished: z.boolean(),
    optionTypes: z.array(OptionType),
    variants: z.array(Variant),
    photos: z.array(Media),
    version: z.number().int(),
    modifierGroups: z.array(ModifierGroup),
  })
  .meta({ id: 'Product' });

export const OpeningHours = z.object({ weekday: z.number().int().min(1).max(7), opens: hhmm, closes: hhmm }).meta({ id: 'OpeningHours' });
export const StoreException = z
  .object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), closed: z.boolean(), opens: hhmm.nullable().optional(), closes: hhmm.nullable().optional(), note: optionalText(200) })
  .meta({ id: 'StoreException' });

export const StoreSummary = z
  .object({
    id: Id,
    merchantId: Id,
    name: z.string(),
    merchantType: z.enum(MERCHANT_TYPES),
    category: z.string(),
    status: z.enum(STORE_STATUSES),
    openNow: z.boolean(),
    acceptingOrders: z.boolean(),
    prepMinutes: z.number().int(),
    deliveryEnabled: z.boolean(),
    pickupEnabled: z.boolean(),
    minimumOrder: Money.nullable(),
    location: LatLng,
    quartier: z.string(),
    landmark: z.string(),
    zoneId: Id.nullable(),
  })
  .meta({ id: 'StoreSummary' });
export const StoreDetail = StoreSummary.extend({
  description: z.object({ fr: z.string().nullable(), en: z.string().nullable() }),
  addressText: z.string(),
  hours: z.array(OpeningHours),
  exceptions: z.array(StoreException),
  logo: Media.nullable(),
  cover: Media.nullable(),
  returnPolicy: z.object({ fr: z.string().nullable(), en: z.string().nullable() }),
  returnWindowDays: z.number().int().nullable(),
  servedZoneIds: z.array(Id),
  verified: z.boolean(),
  hideOutOfStock: z.boolean(),
  products: z.array(Product),
}).meta({ id: 'StoreDetail' });
export const StoreList = z.object({ items: z.array(StoreSummary), nextCursor: z.string().nullable() }).meta({ id: 'StoreList' });

export const StoreListQuery = z.object({
  city: Id,
  category: z.string().max(60).optional(),
  type: z.enum(MERCHANT_TYPES).optional(),
  /** Only stores offering this way of getting the order (§2B.3 filters). */
  fulfilment: z.enum(['DELIVERY', 'PICKUP']).optional(),
  cursor: Cursor.optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export const MerchantInput = z.object({
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  legalName: text(200),
  displayName: text(120),
  type: z.enum(MERCHANT_TYPES),
  taxId: optionalText(60),
}).meta({ id: 'MerchantInput' });
export const MerchantStatusInput = z.object({ status: z.enum(['APPROVED', 'SUSPENDED']), reason: text(500) }).meta({ id: 'MerchantStatusInput' });

export const StoreInput = z.object({
  cityId: Id,
  name: text(120),
  descriptionFr: optionalText(2000),
  descriptionEn: optionalText(2000),
  category: text(60),
  avgPrepMinutes: z.number().int().min(0).max(24 * 60),
  minimumOrderMinor: minor.nullable().optional(),
  deliveryEnabled: z.boolean().default(true),
  pickupEnabled: z.boolean().default(false),
  addressText: text(300),
  landmark: text(300),
  quartier: text(120),
  phone: text(30),
  location: LatLng,
  logoId: Id.nullable().optional(),
  coverId: Id.nullable().optional(),
  returnPolicyFr: optionalText(4000),
  returnPolicyEn: optionalText(4000),
  returnWindowDays: z.number().int().min(0).max(365).nullable().optional(),
  servedZoneIds: z.array(Id).max(50).default([]),
  hideOutOfStock: z.boolean().default(false),
}).meta({ id: 'StoreInput' });
export const StoreUpdate = patchOf(StoreInput.omit({ cityId: true })).extend({ reason: text(500) }).meta({ id: 'StoreUpdate' });
/** What the merchant edits on its own store page; name, category, location and zones stay with the platform team. */
export const PartnerStoreUpdate = StoreUpdate.pick({
  descriptionFr: true,
  descriptionEn: true,
  returnPolicyFr: true,
  returnPolicyEn: true,
  returnWindowDays: true,
  minimumOrderMinor: true,
  hideOutOfStock: true,
  logoId: true,
  coverId: true,
  phone: true,
  landmark: true,
  avgPrepMinutes: true,
  reason: true,
}).meta({ id: 'PartnerStoreUpdate' });
export const StoreHoursInput = z.object({ hours: z.array(OpeningHours).max(50), reason: text(500) }).meta({ id: 'StoreHoursInput' });
export const StoreExceptionInput = StoreException.extend({ reason: text(500) }).meta({ id: 'StoreExceptionInput' });
export const StoreStatusInput = z.object({ status: z.enum(STORE_STATUSES), busyExtraMinutes: z.number().int().min(0).max(240).optional(), reason: optionalText(500) }).meta({ id: 'StoreStatusInput' });
export const StoreStatusResult = z.object({ id: Id, status: z.enum(STORE_STATUSES), busyExtraMinutes: z.number().int() }).meta({ id: 'StoreStatusResult' });

export const ModifierInput = z.object({ nameFr: text(120), nameEn: text(120), priceDeltaMinor: minor.default('0'), inStock: z.boolean().default(true) });
export const ModifierGroupInput = z.object({
  nameFr: text(120),
  nameEn: text(120),
  minSelect: z.number().int().min(0).max(50),
  maxSelect: z.number().int().min(1).max(50),
  modifiers: z.array(ModifierInput).min(1).max(50),
});
const isoDate = z.iso.datetime({ offset: true });
export const OptionTypeInput = z.object({ key: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/), nameFr: text(40), nameEn: text(40) });
const variantFields = {
  /** Generated when left out. */
  sku: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._\-/]+$/).optional(),
  barcode: z.string().trim().min(4).max(64).regex(/^[A-Za-z0-9-]+$/).nullable().optional(),
  options: z.record(z.string(), text(60)).default({}),
  photoId: Id.nullable().optional(),
  trackInventory: z.boolean().default(false),
  inStock: z.boolean().default(true),
  lowStockThreshold: z.number().int().min(0).max(1_000_000).nullable().optional(),
};
export const VariantInput = z
  .object({
    ...variantFields,
    priceMinor: minor,
    salePriceMinor: minor.nullable().optional(),
    saleStartsAt: isoDate.nullable().optional(),
    saleEndsAt: isoDate.nullable().optional(),
    /** Opening quantity (a RECEIVED movement) for a tracked variant. */
    initialStock: z.number().int().min(0).max(1_000_000).optional(),
  })
  .meta({ id: 'VariantInput' });
export const VariantUpdate = patchOf(z.object(variantFields)).extend({ archived: z.boolean().optional() }).meta({ id: 'VariantUpdate' });
export const VariantPriceInput = z
  .object({
    priceMinor: minor,
    salePriceMinor: minor.nullable().optional(),
    saleStartsAt: isoDate.nullable().optional(),
    saleEndsAt: isoDate.nullable().optional(),
    reason: text(500),
  })
  .meta({ id: 'VariantPriceInput' });
export const StockInput = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('RECEIVED'), units: z.number().int().min(1).max(1_000_000), reason: optionalText(500) }),
    z.object({ kind: z.literal('RETURNED'), units: z.number().int().min(1).max(1_000_000), reason: text(500) }),
    z.object({ kind: z.literal('ADJUSTED'), delta: z.number().int().min(-1_000_000).max(1_000_000).refine((d) => d !== 0), reason: text(500) }),
    /** Stock take: set the counted quantity; the difference is an ADJUSTED movement. */
    z.object({ kind: z.literal('COUNT'), quantity: z.number().int().min(0).max(1_000_000), reason: text(500) }),
  ])
  .meta({ id: 'StockInput' });
export const AvailabilityInput = z.object({ inStock: z.boolean() }).meta({ id: 'AvailabilityInput' });
export const ProductInput = z
  .object({
    nameFr: text(200),
    nameEn: text(200),
    descriptionFr: optionalText(4000),
    descriptionEn: optionalText(4000),
    category: optionalText(80),
    brand: optionalText(80),
    tags: z.array(text(40)).max(20).default([]),
    status: z.enum(PRODUCT_STATUSES).default('DRAFT'),
    /** Simple product: price and in-stock toggle of its default variant. */
    priceMinor: minor.optional(),
    inStock: z.boolean().default(true),
    /** Products with options: up to 3 option types and their variants. */
    optionTypes: z.array(OptionTypeInput).max(3).default([]),
    variants: z.array(VariantInput).max(200).optional(),
    photoIds: z.array(Id).max(8).default([]),
    itemClass: optionalText(40),
    sizeClass: z.enum(SIZE_CLASSES).default('SMALL'),
    weightGrams: z.number().int().min(0).max(1_000_000).nullable().optional(),
    ageRestricted: z.boolean().default(false),
    prescriptionRequired: z.boolean().default(false),
    prepMinutes: z.number().int().min(0).max(24 * 60).nullable().optional(),
    modifierGroups: z.array(ModifierGroupInput).max(20).default([]),
  })
  .meta({ id: 'ProductInput' });
/** Product fields only: variants, prices, stock and photos have their own endpoints. priceMinor/inStock still update a simple product's default variant. */
export const ProductUpdate = patchOf(ProductInput.omit({ variants: true, photoIds: true, optionTypes: true })).meta({ id: 'ProductUpdate' });
export const ProductPhotosInput = z.object({ photoIds: z.array(Id).max(8) }).meta({ id: 'ProductPhotosInput' });
export const ProductListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().max(80).optional(),
  brand: z.string().max(80).optional(),
  inStock: z.enum(['true', 'false']).optional(),
  minPrice: z.coerce.number().int().min(0).optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  sort: z.enum(['name', 'price_asc', 'price_desc', 'newest']).default('name'),
  cursor: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
export const ProductList = z
  .object({ items: z.array(Product), nextCursor: z.number().int().nullable(), facets: z.object({ categories: z.array(z.string()), brands: z.array(z.string()) }) })
  .meta({ id: 'ProductList' });
export const PartnerProductQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(PRODUCT_STATUSES).optional(),
  category: z.string().max(80).optional(),
  lowStock: z.enum(['true', 'false']).optional(),
  cursor: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});
export const PartnerProductList = z.object({ items: z.array(Product), nextCursor: z.number().int().nullable(), total: z.number().int() }).meta({ id: 'PartnerProductList' });
export const StockMovementDto = z
  .object({ id: Id, kind: z.string(), delta: z.number().int(), units: z.number().int(), reason: z.string().nullable(), orderId: Id.nullable(), actorId: Id.nullable(), createdAt: z.iso.datetime() })
  .meta({ id: 'StockMovement' });
export const PriceHistoryDto = z
  .object({ id: Id, price: Money, salePrice: Money.nullable(), saleStartsAt: z.iso.datetime().nullable(), saleEndsAt: z.iso.datetime().nullable(), actorId: Id.nullable(), reason: z.string(), createdAt: z.iso.datetime() })
  .meta({ id: 'PriceHistory' });
export const StockAlertDto = z
  .object({ id: Id, variantId: Id, productId: Id, productName: I18nName, sku: z.string(), options: z.record(z.string(), z.string()), quantity: z.number().int(), threshold: z.number().int(), createdAt: z.iso.datetime() })
  .meta({ id: 'StockAlert' });
export const ProductReportInput = z
  .object({ reason: z.enum(['PROHIBITED', 'COUNTERFEIT', 'WRONG_INFO', 'OFFENSIVE', 'PRICE', 'OTHER']), note: optionalText(1000) })
  .meta({ id: 'ProductReportInput' });
export const ReportDecisionInput = z.object({ action: z.enum(['DISMISS', 'UNPUBLISH']), reason: text(500) }).meta({ id: 'ReportDecisionInput' });
export const ModerationDecisionInput = z.object({ decision: z.enum(['APPROVE', 'REJECT']), reason: text(500) }).meta({ id: 'ModerationDecisionInput' });
export const MediaDecisionInput = ModerationDecisionInput;
export const PublishInput = z.object({ published: z.boolean(), reason: text(500) }).meta({ id: 'PublishInput' });
export const StoreCategoryDto = z
  .object({ key: z.string(), name: I18nName, merchantTypes: z.array(z.enum(MERCHANT_TYPES)), position: z.number().int(), active: z.boolean() })
  .meta({ id: 'StoreCategory' });
export const StoreCategoryInput = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/),
    nameFr: text(80),
    nameEn: text(80),
    merchantTypes: z.array(z.enum(MERCHANT_TYPES)).default([]),
    position: z.number().int().min(0).max(1000).default(0),
    active: z.boolean().default(true),
    reason: text(500),
  })
  .meta({ id: 'StoreCategoryInput' });
export const StaffInput = z
  .object({
    phone: text(30),
    name: optionalText(120),
    storeIds: z.array(Id).min(1).max(100),
    permissions: z.array(z.enum(['ORDERS', 'CATALOGUE', 'STOCK', 'PRICES', 'PROMOTIONS', 'FINANCE_VIEW', 'STAFF_ADMIN'])).min(1),
  })
  .meta({ id: 'StaffInput' });
export const StaffUpdate = z
  .object({ permissions: z.array(z.enum(['ORDERS', 'CATALOGUE', 'STOCK', 'PRICES', 'PROMOTIONS', 'FINANCE_VIEW', 'STAFF_ADMIN'])).min(1) })
  .meta({ id: 'StaffUpdate' });
export const BulkPriceInput = z
  .object({
    variantIds: z.array(Id).max(5000).optional(),
    category: z.string().max(80).optional(),
    /** Every active variant of the store (instead of ids or a category). */
    all: z.boolean().default(false),
    mode: z.enum(['PERCENT', 'FIXED']),
    /** PERCENT: basis points (−5000 = −50 %); FIXED: minor units added (negative lowers). */
    value: z.number().int().min(-1_000_000_000).max(1_000_000_000),
    apply: z.boolean().default(false),
    reason: text(500),
  })
  .meta({ id: 'BulkPriceInput' });
export const BulkStockInput = z
  .object({
    rows: z.array(z.object({ variantId: Id.optional(), sku: z.string().max(64).optional(), quantity: z.number().int().min(0).max(1_000_000) })).min(1).max(5000),
    reason: text(500),
  })
  .meta({ id: 'BulkStockInput' });
export const BulkStatusInput = z.object({ productIds: z.array(Id).min(1).max(5000), status: z.enum(['ACTIVE', 'ARCHIVED']), reason: text(500) }).meta({ id: 'BulkStatusInput' });

// ───────────── Addresses ─────────────

export const AddressInput = z
  .object({
    label: optionalText(60),
    location: LatLng,
    pinSource: z.enum(['GPS', 'MANUAL']),
    accuracyMeters: z.number().int().min(0).max(100_000).nullable().optional(),
    landmark: text(300),
    quartier: text(120),
    details: optionalText(300),
    contactName: text(120),
    contactPhone: text(30),
  })
  .meta({ id: 'AddressInput' });
export const AddressUpdate = patchOf(AddressInput).meta({ id: 'AddressUpdate' });
export const Address = z
  .object({
    id: Id,
    label: z.string().nullable(),
    location: LatLng,
    pinSource: z.enum(['GPS', 'MANUAL']),
    accuracyMeters: z.number().int().nullable(),
    landmark: z.string(),
    quartier: z.string(),
    details: z.string().nullable(),
    contactName: z.string(),
    contactPhone: z.string(),
    cityId: Id.nullable(),
    zoneId: Id.nullable(),
    inZone: z.boolean(),
  })
  .meta({ id: 'Address' });
export const AddressCheckInput = z.object({ location: LatLng, accuracyMeters: z.number().int().min(0).max(100_000).nullable().optional() }).meta({ id: 'AddressCheckInput' });
export const AddressCheck = z
  .object({
    inZone: z.boolean(),
    zone: z.object({ id: Id, name: I18nName }).nullable(),
    cityId: Id.nullable(),
    lowAccuracy: z.boolean(),
  })
  .meta({ id: 'AddressCheck' });

// ───────────── Quotes ─────────────

/** Address given inline (not saved) or by saved address id. */
export const AddressRef = z
  .union([z.object({ addressId: Id }), AddressInput])
  .meta({ id: 'AddressRef' });

export const CartItem = z.object({ productId: Id, variantId: Id.optional(), quantity: z.number().int().min(1).max(99), modifierIds: z.array(Id).max(50).default([]) });

export const ParcelInput = z
  .object({
    contentsCategory: z.string().min(1).max(40),
    description: optionalText(300),
    declaredValueMinor: minor,
    insured: z.boolean(),
    sizeClass: z.enum(SIZE_CLASSES),
    weightGrams: z.number().int().min(0).max(1_000_000).nullable().optional(),
    fragile: z.boolean().default(false),
    /** The sender confirms the parcel contains no prohibited content (§16.44). */
    compliesWithRules: z.literal(true),
    payer: z.literal('SENDER'),
  })
  .meta({ id: 'ParcelInput' });

export const QuoteRequest = z
  .object({
    type: z.enum(ORDER_TYPES),
    fulfilmentMethod: z.enum(FULFILMENT_METHODS),
    storeId: Id.optional(),
    items: z.array(CartItem).max(100).default([]),
    pickup: AddressRef.optional(),
    dropoff: AddressRef.optional(),
    parcel: ParcelInput.optional(),
    paymentMethod: z.enum(PAYMENT_METHODS),
    tipMinor: minor.default('0'),
    /** Customer confirms being of legal age for age-restricted items (§16.48). */
    ageConfirmed: z.boolean().default(false),
    /** What to do with a missing item if the customer does not answer in time (§16.15). */
    missingItemDefault: z.enum(['SUBSTITUTE', 'REMOVE', 'CANCEL']).default('REMOVE'),
  })
  .meta({ id: 'QuoteRequest' });

export const QuoteLine = z
  .object({
    kind: z.string(),
    label: z.string().describe('i18n key, e.g. quote.line.DELIVERY_FEE'),
    amount: Money,
    /** Informational only (e.g. tax included in prices); not added to the total. */
    included: z.boolean(),
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .meta({ id: 'QuoteLine' });

export const SnapshotItem = z
  .object({
    /** Order lines only. */
    id: Id.optional(),
    productId: Id,
    variantId: Id.nullable().optional(),
    variant: z.object({ sku: z.string(), options: z.array(z.object({ type: I18nName, value: z.string() })) }).nullable().optional(),
    /** Order lines only: ACTIVE, REMOVED (missing) or SUBSTITUTED. */
    status: z.enum(['ACTIVE', 'REMOVED', 'SUBSTITUTED']).optional(),
    replacesItemId: Id.nullable().optional(),
    name: I18nName,
    quantity: z.number().int(),
    unitPrice: Money,
    options: z.array(z.object({ group: I18nName, name: I18nName, priceDelta: Money })),
    lineTotal: Money,
    ageRestricted: z.boolean(),
    /** Catalogue version the quote was priced on (quotes only). */
    productVersion: z.number().int().optional(),
    variantVersion: z.number().int().optional(),
  })
  .meta({ id: 'SnapshotItem' });

export const AddressSnapshot = z
  .object({
    location: LatLng,
    pinSource: z.string().nullable(),
    landmark: z.string(),
    quartier: z.string(),
    details: z.string().nullable(),
    contactName: z.string(),
    /** Only for the customer who placed the order; others call through the call endpoint (§16.6). */
    contactPhone: z.string().nullable(),
    zoneId: Id,
    zoneName: I18nName,
    neighbourhoodId: Id.nullable(),
    storeName: z.string().optional(),
  })
  .meta({ id: 'AddressSnapshot' });

export const Quote = z
  .object({
    id: Id,
    type: z.enum(ORDER_TYPES),
    fulfilmentMethod: z.enum(FULFILMENT_METHODS),
    storeId: Id.nullable(),
    currency: z.string(),
    items: z.array(SnapshotItem),
    pickup: AddressSnapshot.nullable(),
    dropoff: AddressSnapshot.nullable(),
    lines: z.array(QuoteLine),
    subtotal: Money,
    tip: Money,
    total: Money,
    paymentMethod: z.enum(PAYMENT_METHODS),
    /** Who charges and who receives the money (§16.31). */
    payee: z.object({ chargedBy: z.string(), receivedBy: z.string() }),
    routing: z
      .object({ distanceMeters: z.number().int(), durationSeconds: z.number().int(), provider: z.string(), mode: z.string(), fallback: z.boolean() })
      .nullable(),
    parcel: z
      .object({ contentsCategory: z.string(), declaredValue: Money, insured: z.boolean(), liabilityCap: Money, sizeClass: z.enum(SIZE_CLASSES), fragile: z.boolean() })
      .nullable(),
    ageRestricted: z.boolean(),
    expiresAt: z.iso.datetime(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Quote' });

// ───────────── Orders ─────────────

export const CreateOrder = z.object({ quoteId: Id }).meta({ id: 'CreateOrder' });

export const OrderEventDto = z
  .object({
    id: Id,
    machine: z.enum(MACHINES),
    actorType: z.string(),
    fromState: z.string(),
    toState: z.string(),
    reason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'OrderEvent' });

export const Order = z
  .object({
    id: Id,
    number: z.string(),
    quoteId: Id,
    type: z.enum(ORDER_TYPES),
    fulfilmentMethod: z.enum(FULFILMENT_METHODS),
    storeId: Id.nullable(),
    fulfilmentStatus: z.enum(FULFILMENT_STATUSES),
    paymentStatus: z.enum(PAYMENT_STATUSES),
    assignmentStatus: z.enum(ASSIGNMENT_STATUSES),
    prescriptionStatus: z.enum(PRESCRIPTION_STATUSES),
    paymentMethod: z.string(),
    items: z.array(SnapshotItem),
    pickup: AddressSnapshot.nullable(),
    dropoff: AddressSnapshot.nullable(),
    lines: z.array(QuoteLine),
    subtotal: Money,
    tip: Money,
    total: Money,
    parcel: z.record(z.string(), z.unknown()).nullable(),
    ageCheckRequired: z.boolean(),
    ageChecked: z.boolean(),
    missingItemDefault: z.enum(['SUBSTITUTE', 'REMOVE', 'CANCEL']),
    /** Accepted changes after approval (substitutions, removed items); subtotal and total stay as quoted. */
    adjustments: Money,
    /** total + adjustments: what the customer owes now. */
    amountDue: Money,
    pendingCustomerConfirmation: z.boolean(),
    changeRequests: z.array(z.lazy(() => ChangeRequestDto)),
    /** Set by the merchant with the preparation time (§5.2). */
    estimatedReadyAt: z.iso.datetime().nullable(),
    handoverVerified: z.boolean(),
    proofPhoto: z.boolean(),
    version: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Order' });
export const ChangeRequestDto = z
  .object({
    id: Id,
    orderItemId: Id,
    status: z.enum(['PENDING', 'RESOLVED', 'VOID']),
    substitute: z
      .object({ productId: Id, variantId: Id, name: I18nName, variant: z.object({ sku: z.string(), options: z.array(z.object({ type: I18nName, value: z.string() })) }).nullable(), quantity: z.number().int(), unitPrice: Money, lineTotal: Money })
      .nullable(),
    note: z.string().nullable(),
    defaultAction: z.enum(['SUBSTITUTE', 'REMOVE', 'CANCEL']),
    expiresAt: z.iso.datetime(),
    outcome: z.enum(['SUBSTITUTE', 'REMOVE', 'CANCEL']).nullable(),
    decidedBy: z.string().nullable(),
    amountDelta: Money,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'ChangeRequest' });
export const MissingItemInput = z
  .object({
    orderItemId: Id,
    substitute: z.object({ variantId: Id, quantity: z.number().int().min(1).max(99) }).nullable().optional(),
    note: optionalText(300),
  })
  .meta({ id: 'MissingItemInput' });
export const ChangeAnswerInput = z.object({ choice: z.enum(['SUBSTITUTE', 'REMOVE', 'CANCEL']) }).meta({ id: 'ChangeAnswerInput' });
export const OrderList = z.object({ items: z.array(Order), nextCursor: z.string().nullable() }).meta({ id: 'OrderList' });
export const OrderListQuery = z.object({ cursor: Cursor.optional(), limit: z.coerce.number().int().min(1).max(50).optional() });

export const TransitionInput = z
  .object({
    machine: z.enum(MACHINES),
    to: z.string().min(1).max(40),
    /** The capacity the caller acts in; the server checks the caller really holds it for this order. */
    as: z.enum(['CUSTOMER', 'MERCHANT', 'PHARMACIST', 'RIDER', 'SUPPORT']),
    reason: optionalText(500),
    /** Expected order version (optimistic concurrency, §12.4). */
    version: z.number().int().optional(),
    /** PREPARING: minutes until ready, announced by the merchant (§5.2). */
    prepMinutes: z.number().int().min(1).max(24 * 60).optional(),
    /** CANCELLED / FAILED: coded reason, e.g. PICKUP_NO_SHOW (§16.26). */
    reasonCode: z.string().regex(/^[A-Z][A-Z0-9_]{2,39}$/).optional(),
    /** Support only: who is at fault, which decides fee and refund (§16.26). */
    fault: z.enum(FAULTS).optional(),
    /** Support only: waive the customer's fee. */
    waiveFee: z.boolean().optional(),
  })
  .meta({ id: 'TransitionInput' });
export const AgeCheckInput = z.object({ result: z.enum(['PASSED', 'REFUSED']), as: z.enum(['MERCHANT', 'RIDER']) }).meta({ id: 'AgeCheckInput' });

export const QuoteConflict = ErrorBody.extend({ quote: Quote.optional() }).meta({ id: 'QuoteConflict' });
