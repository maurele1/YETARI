import { z } from 'zod';
import { EQUIPMENT, VEHICLE_TYPES } from '../rules/registry';
import { CancellationDto, CustomerIssue } from './exceptions-schemas';
import { FULFILMENT_STATUSES, I18nName, Id, LatLng, Money, Order, OrderEventDto, ORDER_TYPES, StoreSummary } from './schemas';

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

/** A stop of a job the rider holds (§16.23): exact pin, landmark and name; never a phone number (§16.6). */
export const JobStop = z
  .object({
    location: LatLng,
    landmark: z.string(),
    quartier: z.string(),
    details: z.string().nullable(),
    /** Store name, or the sender's / recipient's name. */
    name: z.string(),
    zoneName: I18nName,
    /** Only a zone and a landmark were given: `location` is the zone's centre and `area` its outline. */
    approximate: z.boolean(),
    area: z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(z.array(z.array(z.array(z.number())))) }).nullable(),
  })
  .meta({ id: 'JobStop' });
export const RiderJob = z
  .object({
    orderId: Id,
    number: z.string(),
    type: z.enum(ORDER_TYPES),
    fulfilmentStatus: z.enum(FULFILMENT_STATUSES),
    assignmentStatus: z.string(),
    version: z.number().int(),
    /** Hidden (null) once the job has ended and the grace period is over (§16.23). */
    pickup: JobStop.nullable(),
    dropoff: JobStop.nullable(),
    /** The customer's live position when they share it (§16.23). */
    customerLive: z.object({ location: LatLng, accuracyMeters: z.number().int().nullable(), locationAt: z.iso.datetime() }).nullable(),
    /** Road distance and time from the rider's last position to the next stop; `fallback` = straight-line estimate. */
    route: z.object({ distanceMeters: z.number().int(), durationSeconds: z.number().int(), fallback: z.boolean() }).nullable(),
    arrivedAtPickupAt: z.iso.datetime().nullable(),
    arrivedAtDropoffAt: z.iso.datetime().nullable(),
    /** Problems the rider reported on this job (§16.27); `dueAt` ends the wait at the door. */
    issues: z.array(z.object({ kind: z.string(), status: z.enum(['OPEN', 'ESCALATED', 'RESOLVED']), dueAt: z.iso.datetime().nullable() })),
    /** Whether the call buttons work (active order plus the grace period, §16.6). */
    canCall: z.boolean(),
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
/** What a rider sees before accepting (§16.23): areas, distances, time and earnings; no exact pin, name or phone. */
export const OfferPreview = z
  .object({
    type: z.enum(ORDER_TYPES),
    storeName: z.string().nullable(),
    pickupArea: z.string().nullable(),
    dropoffArea: z.string().nullable(),
    distanceToPickupMeters: z.number().int().nullable(),
    etaToPickupSeconds: z.number().int().nullable(),
    tripDistanceMeters: z.number().int().nullable(),
    earnings: Money.nullable(),
    itemCount: z.number().int(),
    ageCheckRequired: z.boolean(),
    amountToCollect: Money.nullable(),
  })
  .meta({ id: 'OfferPreview' });
export const RiderOffer = z.object({ id: Id, orderId: Id, expiresAt: z.iso.datetime(), preview: OfferPreview }).meta({ id: 'RiderOffer' });
export const RiderStatus = z
  .object({
    availability: z.enum(['ONLINE', 'OFFLINE']),
    cityId: Id.nullable(),
    locationAt: z.iso.datetime().nullable(),
    /** Older than dispatch.locationFreshness (§9): shown as stale. */
    stale: z.boolean(),
    /** Approval (§16.5); only APPROVED riders with valid documents can go online. */
    approval: z.enum(['APPLIED', 'DOCUMENTS_SUBMITTED', 'TRAINING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'DEACTIVATED']),
    /** Why the rider cannot go online, if they cannot. */
    blockedBy: z.enum(['RIDER_NOT_APPROVED', 'RIDER_DOCUMENTS_EXPIRED']).nullable(),
    activeJob: RiderJob.nullable(),
    offers: z.array(RiderOffer),
  })
  .meta({ id: 'RiderStatus' });
export const FAIL_REASONS = ['RECIPIENT_UNREACHABLE', 'REFUSED_AT_DOOR', 'WRONG_ADDRESS', 'AGE_CHECK_REFUSED', 'INCIDENT', 'OTHER'] as const;
/** A failed delivery (§16.27): the coded reason decides who pays (§16.26); unreachable needs the wait at the door first. */
export const FailInput = z.object({ reason, reasonCode: z.enum(FAIL_REASONS).default('OTHER') }).meta({ id: 'FailInput' });

// ───────────── Calls and the customer's live location (§16.6, §16.23) ─────────────

export const CallInput = z
  .object({
    /** PICKUP = store or sender, DROPOFF = recipient, CUSTOMER = the customer's account phone, RIDER = the assigned rider. */
    to: z.enum(['PICKUP', 'DROPOFF', 'CUSTOMER', 'RIDER']),
    as: z.enum(['CUSTOMER', 'MERCHANT', 'RIDER', 'SUPPORT']),
  })
  .meta({ id: 'CallInput' });
export const CallResult = z
  .object({ method: z.enum(['DIRECT', 'MASKED']), dial: z.string(), expiresAt: z.iso.datetime().nullable() })
  .meta({ id: 'CallResult' });
export const LiveLocationInput = z
  .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracyMeters: z.number().int().min(0).max(100_000).nullable().optional(), at: z.iso.datetime({ offset: true }) })
  .meta({ id: 'LiveLocationInput' });

// ───────────── Admin: live orders, riders, dispatch ─────────────

export const DispatchInput = z.object({ riderId: Id, reason }).meta({ id: 'DispatchInput' });
export const ReleaseInput = z.object({ reason }).meta({ id: 'ReleaseInput' });
export const RiderApprovalInput = z.object({ status: z.enum(['APPROVED', 'SUSPENDED', 'DEACTIVATED', 'REJECTED']), reason }).meta({ id: 'RiderApprovalInput' });
/** The rider's vehicle and equipment decide which jobs they may receive (§16.28). */
export const RiderVehicleInput = z
  .object({ vehicleType: z.enum(VEHICLE_TYPES), equipment: z.array(z.enum(EQUIPMENT)).max(EQUIPMENT.length).default([]), reason })
  .meta({ id: 'RiderVehicleInput' });
export const RiderVehicle = z.object({ id: Id, vehicleType: z.enum(VEHICLE_TYPES), equipment: z.array(z.enum(EQUIPMENT)) }).meta({ id: 'RiderVehicle' });
/** One offer of an order with the dispatcher's reasoning (§16.18 "for audits and disputes"). */
export const AdminOffer = z
  .object({
    id: Id,
    riderId: Id,
    riderName: z.string().nullable(),
    outcome: z.enum(['PENDING', 'ACCEPTED', 'REJECTED', 'TIMEOUT', 'INVALIDATED']),
    /** Null for automatic offers. */
    offeredBy: Id.nullable(),
    reason: z.string().nullable(),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    respondedAt: z.iso.datetime().nullable(),
    radiusMeters: z.number().int().nullable(),
    distanceMeters: z.number().int().nullable(),
    etaSeconds: z.number().int().nullable(),
    scoring: z
      .object({
        reason: z.enum(['ONLY_CANDIDATE', 'BEST_QUALITY', 'FAIRNESS']),
        radiusMeters: z.number().int(),
        candidates: z.array(
          z.object({
            riderId: Id,
            distanceMeters: z.number().int(),
            etaSeconds: z.number().int(),
            comparable: z.boolean(),
            newPartner: z.boolean(),
            score: z.number().int(),
            parts: z.object({ rating: z.number().int(), complaints: z.number().int(), onTime: z.number().int(), acceptance: z.number().int() }),
          }),
        ),
      })
      .nullable(),
  })
  .meta({ id: 'AdminOffer' });
const RiderRef = z.object({ id: Id, name: z.string().nullable(), locationAt: z.iso.datetime().nullable(), stale: z.boolean() });
export const AdminOrderRow = Order.extend({
  store: z.object({ id: Id, name: z.string() }).nullable(),
  rider: RiderRef.nullable(),
  pendingOffer: z.object({ riderId: Id, riderName: z.string().nullable(), expiresAt: z.iso.datetime(), automatic: z.boolean() }).nullable(),
  /** No rider found within the maximum radius: in the manual queue with an alert since then (§9). */
  needsRiderSince: z.iso.datetime().nullable(),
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
    approval: z.enum(['APPLIED', 'DOCUMENTS_SUBMITTED', 'TRAINING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'DEACTIVATED']),
    /** An expired document blocks dispatch (§16.5). */
    documentsExpired: z.boolean(),
    vehicleType: z.enum(VEHICLE_TYPES),
    equipment: z.array(z.enum(EQUIPMENT)),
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
    /**
     * First name, and the rider's position while they hold the job (§16.23 "see the rider approaching"),
     * always with the time it was taken; a stale one is shown as stale (§9, §12.1).
     */
    rider: z.object({ firstName: z.string().nullable(), location: LatLng.nullable(), locationAt: z.iso.datetime().nullable(), stale: z.boolean() }).nullable(),
    arrivedAt: z.iso.datetime().nullable(),
    /** Whether the customer is sharing their live position with the rider now. */
    sharingLocation: z.boolean(),
    issue: CustomerIssue.nullable(),
    cancellation: CancellationDto.nullable(),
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
