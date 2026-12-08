import { z } from 'zod';
import { AddressSnapshot, FULFILMENT_STATUSES, I18nName, Id, LatLng, Money, Order, OrderEventDto, ORDER_TYPES, StoreSummary } from './schemas';

/**
 * Contracts for the delivery interfaces (step 1.6): handover codes, rider
 * availability and offers, manual dispatch, tracking, search, favourites,
 * reorder and push devices.
 */

const reason = z.string().trim().min(3).max(500);

// ───────────── Handover (§10.3) ─────────────

export const HandoverCodeDto = z
  .object({ code: z.string(), kind: z.enum(['DELIVERY', 'PICKUP']), expiresAt: z.iso.datetime(), used: z.boolean() })
  .meta({ id: 'HandoverCode' });
export const HandoverInput = z.object({ code: z.string().trim().min(4).max(8), as: z.enum(['MERCHANT', 'RIDER']) }).meta({ id: 'HandoverInput' });
export const HandoverResultDto = z
  .object({
    /** The code was right; the handover is recorded. */
    verified: z.literal(true),
    /** Null when the order is finished; otherwise the step still missing (e.g. paymentSucceeded, ageCheckDone). */
    pending: z.string().nullable(),
    order: Order,
  })
  .meta({ id: 'HandoverResult' });

// ───────────── Riders (§9, §12.3) ─────────────

export const RiderAvailabilityInput = z.object({ availability: z.enum(['ONLINE', 'OFFLINE']) }).meta({ id: 'RiderAvailabilityInput' });
export const RiderLocationsInput = z
  .object({
    /** Fixes batched while offline keep the time they were taken (§12.3). */
    points: z
      .array(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracyMeters: z.number().int().min(0).max(100_000).nullable().optional(), at: z.iso.datetime({ offset: true }) }))
      .min(1)
      .max(500),
  })
  .meta({ id: 'RiderLocationsInput' });

export const RiderJob = z
  .object({
    orderId: Id,
    number: z.string(),
    type: z.enum(ORDER_TYPES),
    fulfilmentStatus: z.enum(FULFILMENT_STATUSES),
    assignmentStatus: z.string(),
    version: z.number().int(),
    pickup: AddressSnapshot.nullable(),
    dropoff: AddressSnapshot.nullable(),
    items: z.array(z.object({ name: I18nName, quantity: z.number().int(), options: z.string() })),
    /** Only when cash is collected at the door (§7.9: off in the pilot). */
    amountToCollect: Money.nullable(),
    estimatedReadyAt: z.iso.datetime().nullable(),
    ageCheckRequired: z.boolean(),
    ageChecked: z.boolean(),
    proofPhotoRequired: z.boolean(),
    proofPhoto: z.boolean(),
    handoverVerified: z.boolean(),
  })
  .meta({ id: 'RiderJob' });
export const RiderOffer = z.object({ id: Id, orderId: Id, expiresAt: z.iso.datetime(), job: RiderJob }).meta({ id: 'RiderOffer' });
export const RiderStatus = z
  .object({
    availability: z.enum(['ONLINE', 'OFFLINE']),
    cityId: Id.nullable(),
    locationAt: z.iso.datetime().nullable(),
    /** Older than dispatch.locationFreshness (§9): shown as stale. */
    stale: z.boolean(),
    activeJob: RiderJob.nullable(),
    offers: z.array(RiderOffer),
  })
  .meta({ id: 'RiderStatus' });
export const FailInput = z.object({ reason }).meta({ id: 'FailInput' });

// ───────────── Admin: live orders, riders, dispatch ─────────────

export const DispatchInput = z.object({ riderId: Id, reason }).meta({ id: 'DispatchInput' });
export const ReleaseInput = z.object({ reason }).meta({ id: 'ReleaseInput' });
const RiderRef = z.object({ id: Id, name: z.string().nullable(), locationAt: z.iso.datetime().nullable(), stale: z.boolean() });
export const AdminOrderRow = Order.extend({
  store: z.object({ id: Id, name: z.string() }).nullable(),
  rider: RiderRef.nullable(),
  pendingOffer: z.object({ riderId: Id, riderName: z.string().nullable(), expiresAt: z.iso.datetime() }).nullable(),
}).meta({ id: 'AdminOrderRow' });
export const AdminOrderQuery = z.object({
  city: Id,
  view: z.enum(['active', 'all', 'needsRider']).default('active'),
  cursor: Id.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export const AdminOrderList = z.object({ items: z.array(AdminOrderRow), nextCursor: Id.nullable() }).meta({ id: 'AdminOrderList' });
export const AdminRider = z
  .object({
    id: Id,
    name: z.string().nullable(),
    /** Only with phoneNumbers.VIEW (§16.6). */
    phone: z.string().nullable(),
    availability: z.enum(['ONLINE', 'OFFLINE']),
    location: LatLng.nullable(),
    locationAt: z.iso.datetime().nullable(),
    stale: z.boolean(),
    activeOrder: z.object({ id: Id, number: z.string(), fulfilmentStatus: z.enum(FULFILMENT_STATUSES) }).nullable(),
  })
  .meta({ id: 'AdminRider' });

// ───────────── Customer: tracking, search, favourites, reorder ─────────────

export const Tracking = z
  .object({
    orderId: Id,
    version: z.number().int(),
    fulfilmentStatus: z.enum(FULFILMENT_STATUSES),
    assignmentStatus: z.string(),
    estimatedReadyAt: z.iso.datetime().nullable(),
    /** First name only and when the rider's phone last sent a position; stale shown as stale (§12.1). */
    rider: z.object({ firstName: z.string().nullable(), locationAt: z.iso.datetime().nullable(), stale: z.boolean() }).nullable(),
    events: z.array(OrderEventDto),
  })
  .meta({ id: 'Tracking' });
export const SearchQuery = z.object({ city: Id, q: z.string().trim().min(2).max(80) });
export const SearchResult = z
  .object({
    stores: z.array(StoreSummary),
    products: z.array(z.object({ id: Id, storeId: Id, storeName: z.string(), name: I18nName, price: Money.nullable(), photo: z.string().nullable() })),
  })
  .meta({ id: 'SearchResult' });
export const Reorder = z
  .object({
    storeId: Id,
    /** Still orderable, to be quoted again at today's prices (§16.9). */
    items: z.array(z.object({ productId: Id, variantId: Id.nullable(), quantity: z.number().int(), modifierIds: z.array(Id), name: I18nName })),
    /** No longer available. */
    unavailable: z.array(z.object({ name: I18nName })),
  })
  .meta({ id: 'Reorder' });
export const ParcelOptionsQuery = z.object({ country: z.string().regex(/^[A-Z]{2}$/) });
export const ParcelOptions = z
  .object({ contentCategories: z.array(z.string()), prohibitedContents: z.array(z.string()) })
  .meta({ id: 'ParcelOptions' });
export const PushDeviceInput = z.object({ token: z.string().trim().min(10).max(300), app: z.enum(['customer', 'rider', 'partner', 'driver']) }).meta({ id: 'PushDeviceInput' });
