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
export const Product = z
  .object({
    id: Id,
    storeId: Id,
    name: I18nName,
    description: z.object({ fr: z.string().nullable(), en: z.string().nullable() }),
    category: z.string().nullable(),
    status: z.enum(PRODUCT_STATUSES),
    price: Money,
    inStock: z.boolean(),
    sizeClass: z.enum(SIZE_CLASSES),
    ageRestricted: z.boolean(),
    prescriptionRequired: z.boolean(),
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
  products: z.array(Product),
}).meta({ id: 'StoreDetail' });
export const StoreList = z.object({ items: z.array(StoreSummary), nextCursor: z.string().nullable() }).meta({ id: 'StoreList' });

export const StoreListQuery = z.object({
  city: Id,
  category: z.string().max(60).optional(),
  type: z.enum(MERCHANT_TYPES).optional(),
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
}).meta({ id: 'StoreInput' });
export const StoreUpdate = patchOf(StoreInput.omit({ cityId: true })).extend({ reason: text(500) }).meta({ id: 'StoreUpdate' });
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
export const ProductInput = z.object({
  nameFr: text(200),
  nameEn: text(200),
  descriptionFr: optionalText(4000),
  descriptionEn: optionalText(4000),
  category: optionalText(80),
  status: z.enum(PRODUCT_STATUSES).default('DRAFT'),
  priceMinor: minor,
  inStock: z.boolean().default(true),
  sizeClass: z.enum(SIZE_CLASSES).default('SMALL'),
  weightGrams: z.number().int().min(0).max(1_000_000).nullable().optional(),
  ageRestricted: z.boolean().default(false),
  prescriptionRequired: z.boolean().default(false),
  prepMinutes: z.number().int().min(0).max(24 * 60).nullable().optional(),
  modifierGroups: z.array(ModifierGroupInput).max(20).default([]),
}).meta({ id: 'ProductInput' });
export const ProductUpdate = patchOf(ProductInput).meta({ id: 'ProductUpdate' });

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

export const CartItem = z.object({ productId: Id, quantity: z.number().int().min(1).max(99), modifierIds: z.array(Id).max(50).default([]) });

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
    productId: Id,
    name: I18nName,
    quantity: z.number().int(),
    unitPrice: Money,
    options: z.array(z.object({ group: I18nName, name: I18nName, priceDelta: Money })),
    lineTotal: Money,
    ageRestricted: z.boolean(),
    /** Catalogue version the quote was priced on (quotes only). */
    productVersion: z.number().int().optional(),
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
    contactPhone: z.string(),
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
    version: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Order' });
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
  })
  .meta({ id: 'TransitionInput' });
export const AgeCheckInput = z.object({ result: z.enum(['PASSED', 'REFUSED']), as: z.enum(['MERCHANT', 'RIDER']) }).meta({ id: 'AgeCheckInput' });

export const QuoteConflict = ErrorBody.extend({ quote: Quote.optional() }).meta({ id: 'QuoteConflict' });
