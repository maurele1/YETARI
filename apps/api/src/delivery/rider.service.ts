import { Injectable, Logger } from '@nestjs/common';
import { badRequest, conflict, forbidden } from '../common/errors';
import type { DispatchOffer, Order } from '../generated/prisma/client';
import { GeoRepository, type GeoJsonMultiPolygon, type LatLng } from '../geo/geo.repository';
import { RoutingService } from '../maps/routing.service';
import { OrderEvents } from '../orders/order-events';
import { TERMINAL_FULFILMENT } from '../orders/state/transitions';
import { ContactService } from './contact.service';
import { ExceptionsService } from '../exceptions/exceptions.service';
import { HandoverService } from '../orders/handover.service';
import { OrdersService, orderInclude, type OrderWithItems } from '../orders/orders.service';
import { OrderStateService, type Actor } from '../orders/state/order-state.service';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import { DispatchService } from './dispatch.service';
import { ProofPhotoService } from './proof-photo.service';

const money = (amountMinor: bigint, currency: string) => ({ amountMinor: amountMinor.toString(), currency });

interface Snapshot {
  location: LatLng;
  pinSource: string | null;
  landmark: string;
  quartier: string;
  details: string | null;
  contactName: string;
  zoneId: string;
  zoneName: { fr: string; en: string };
  neighbourhoodId: string | null;
  storeName?: string;
}
/** The customer gave only a zone and a landmark, no exact pin (§2, §16.23). */
const isApproximate = (s: Snapshot) => s.pinSource === 'ZONE';

/**
 * The rider app's server side (§9, §12.3, §16.9): availability, positions,
 * offers, the active job, pickup, handover with the customer's code, proof
 * photo, failure and (only if cash on delivery is on) cash collected.
 * Rider-facing answers never contain the delivery code (§10.3).
 */
@Injectable()
export class RiderService {
  private readonly log = new Logger(RiderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoRepository,
    private readonly dispatch: DispatchService,
    private readonly orders: OrdersService,
    private readonly state: OrderStateService,
    private readonly handover: HandoverService,
    private readonly rules: RulesService,
    private readonly proofs: ProofPhotoService,
    private readonly contacts: ContactService,
    private readonly routing: RoutingService,
    private readonly events: OrderEvents,
    private readonly exceptions: ExceptionsService,
  ) {}

  async status(riderId: string) {
    const [presence, cityId] = await Promise.all([this.prisma.riderPresence.findUnique({ where: { userId: riderId } }), this.dispatch.riderCity(riderId)]);
    const freshness = await this.dispatch.locationFreshness(cityId);
    const active = await this.dispatch.activeJobOf(riderId);
    const offers = await this.prisma.dispatchOffer.findMany({ where: { riderId, outcome: 'PENDING', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'asc' } });
    const offerOrders = await this.prisma.order.findMany({ where: { id: { in: offers.map((o) => o.orderId) } }, include: orderInclude });
    const byId = new Map(offerOrders.map((o) => [o.id, o]));
    const here = (await this.geo.riderLocations([riderId])).get(riderId) ?? null;
    const presentedOffers = [];
    for (const offer of offers) {
      const o = byId.get(offer.orderId);
      // An offer made for an older assignment version can no longer be accepted.
      if (o && o.assignmentStatus === 'OFFERED' && o.assignmentVersion === offer.assignmentVersion) presentedOffers.push(await this.presentOffer(offer, o, here));
    }
    const [profile, blockedBy] = await Promise.all([this.prisma.riderProfile.findUnique({ where: { userId: riderId }, select: { status: true } }), this.dispatch.approvalProblem(riderId)]);
    return {
      availability: presence?.availability ?? 'OFFLINE',
      approval: profile?.status ?? 'APPLIED',
      blockedBy,
      cityId,
      locationAt: presence?.locationAt?.toISOString() ?? null,
      stale: this.dispatch.isStale(presence?.locationAt ?? null, freshness),
      activeJob: active ? await this.presentJob(await this.orders.get(active.id), riderId) : null,
      offers: presentedOffers,
    };
  }

  /** Going online needs approval and valid documents (§16.5); going offline hands pending offers back at once. */
  async setAvailability(riderId: string, availability: 'ONLINE' | 'OFFLINE') {
    const cityId = await this.dispatch.riderCity(riderId);
    if (!cityId) throw forbidden('RIDER_NOT_ELIGIBLE');
    if (availability === 'ONLINE') {
      const problem = await this.dispatch.approvalProblem(riderId);
      if (problem) throw forbidden(problem);
    }
    await this.prisma.riderPresence.upsert({
      where: { userId: riderId },
      create: { userId: riderId, cityId, availability, availabilityAt: new Date() },
      update: { cityId, availability, availabilityAt: new Date() },
    });
    if (availability === 'OFFLINE') await this.dispatch.withdrawOffers(riderId, 'RIDER_WENT_OFFLINE');
    return this.status(riderId);
  }

  /** Keeps the newest fix (batched points keep their own time, §12.3) and checks the arrival geofence (§16.23). */
  async locations(riderId: string, points: { lat: number; lng: number; accuracyMeters?: number | null; at: string }[]) {
    const now = Date.now();
    const valid = points.map((p) => ({ ...p, when: new Date(p.at) })).filter((p) => p.when.getTime() <= now + CLOCK_SKEW_MS);
    if (valid.length === 0) throw badRequest('LOCATION_IN_FUTURE');
    const newest = valid.reduce((a, b) => (b.when > a.when ? b : a));
    await this.prisma.riderPresence.upsert({ where: { userId: riderId }, create: { userId: riderId, cityId: await this.dispatch.riderCity(riderId) }, update: {} });
    await this.geo.setRiderLocation(riderId, { lat: newest.lat, lng: newest.lng }, newest.accuracyMeters ?? null, newest.when);
    const presence = await this.prisma.riderPresence.findUniqueOrThrow({ where: { userId: riderId } });
    await this.checkArrival(riderId, { lat: newest.lat, lng: newest.lng }).catch((e: unknown) => this.log.warn(`Arrival check failed: ${String(e)}`));
    return { locationAt: presence.locationAt?.toISOString() ?? null };
  }

  /**
   * Arrival geofence (§16.23): within `dispatch.arrivalRadiusMeters` of the
   * next stop's pin, or inside its zone when only a zone was given. Recorded
   * once per stop; the customer is told when the rider reaches them.
   */
  private async checkArrival(riderId: string, here: LatLng) {
    const active = await this.dispatch.activeJobOf(riderId);
    if (!active) return;
    const toDropoff = active.fulfilmentStatus === 'PICKED_UP';
    if (toDropoff ? active.arrivedAtDropoffAt : active.arrivedAtPickupAt) return;
    const stop = (toDropoff ? active.dropoffSnapshot : active.pickupSnapshot) as Snapshot | null;
    if (!stop) return;
    const zoneId = toDropoff ? active.dropoffZoneId : active.pickupZoneId;
    const radius = (await this.rules.get('dispatch.arrivalRadiusMeters', zoneId ? { zoneId } : { cityId: active.cityId })).value as number;
    const arrived = isApproximate(stop) ? await this.geo.zoneCovers(stop.neighbourhoodId ?? stop.zoneId, here) : (await this.geo.distanceMeters(here, stop.location)) <= radius;
    if (!arrived) return;
    const field = toDropoff ? 'arrivedAtDropoffAt' : 'arrivedAtPickupAt';
    const n = await this.prisma.order.updateMany({ where: { id: active.id, assignedRiderId: riderId, [field]: null }, data: { [field]: new Date(), version: { increment: 1 } } });
    if (n.count === 0) return;
    const o = await this.prisma.order.findUniqueOrThrow({ where: { id: active.id } });
    this.events.changed({ orderId: o.id, version: o.version, customerId: o.customerId, storeId: o.storeId, assignedRiderId: o.assignedRiderId, cityId: o.cityId, change: toDropoff ? 'ARRIVED:DROPOFF' : 'ARRIVED:PICKUP' });
  }

  private async myJob(riderId: string, orderId: string): Promise<OrderWithItems> {
    const o = await this.orders.get(orderId);
    if (o.assignedRiderId !== riderId) throw forbidden('ACTOR_NOT_ALLOWED');
    return o;
  }

  async job(riderId: string, orderId: string) {
    return this.presentJob(await this.myJob(riderId, orderId), riderId);
  }

  async pickup(riderId: string, orderId: string, version?: number) {
    await this.myJob(riderId, orderId);
    await this.state.transition(orderId, { machine: 'FULFILMENT', to: 'PICKED_UP', actor: this.actor(riderId), reason: null, expectedVersion: version });
    return this.job(riderId, orderId);
  }

  async fail(riderId: string, orderId: string, reason: string, reasonCode: string) {
    await this.myJob(riderId, orderId);
    if (reasonCode === 'RECIPIENT_UNREACHABLE') await this.exceptions.assertWaitOver(orderId);
    await this.state.transition(orderId, { machine: 'FULFILMENT', to: 'FAILED', actor: this.actor(riderId), reason, reasonCode: reasonCode === 'OTHER' ? null : reasonCode });
    return this.presentJob(await this.orders.get(orderId), riderId);
  }

  /** Cash on delivery only (§7.9: off in the pilot; the state machine refuses otherwise). */
  async cashCollected(riderId: string, orderId: string) {
    const o = await this.myJob(riderId, orderId);
    if (o.fulfilmentStatus !== 'PICKED_UP') throw conflict('TRANSITION_NOT_ALLOWED');
    await this.state.transition(orderId, { machine: 'PAYMENT', to: 'SUCCEEDED', actor: this.actor(riderId), reason: 'CASH_COLLECTED' });
    return this.job(riderId, orderId);
  }

  async proofPhoto(riderId: string, orderId: string, body: Buffer) {
    const o = await this.myJob(riderId, orderId);
    if (o.fulfilmentStatus !== 'PICKED_UP') throw conflict('TRANSITION_NOT_ALLOWED');
    await this.proofs.save(o, body, riderId);
    return this.job(riderId, orderId);
  }

  async proofRequired(o: Pick<Order, 'type' | 'cityId' | 'dropoffZoneId'>): Promise<boolean> {
    const types = (await this.rules.get('orders.proofPhotoRequired', o.dropoffZoneId ? { zoneId: o.dropoffZoneId } : { cityId: o.cityId })).value as string[];
    return types.includes(o.type);
  }

  /**
   * The customer's code at the door (§10.3). A right code records the
   * handover, then the delivery completes when every other prerequisite holds
   * (payment, ID check); otherwise `pending` names what is still missing.
   */
  async deliver(riderId: string, orderId: string, code: string) {
    const o = await this.myJob(riderId, orderId);
    if (o.fulfilmentMethod !== 'DELIVERY' || o.fulfilmentStatus !== 'PICKED_UP') throw conflict('TRANSITION_NOT_ALLOWED');
    if (o.proofPhotoKey === null && (await this.proofRequired(o))) throw conflict('PROOF_PHOTO_REQUIRED');
    return this.orders.completeHandover(o, code, this.actor(riderId));
  }

  async acceptOffer(riderId: string, offerId: string) {
    const o = await this.dispatch.accept(riderId, offerId);
    return this.job(riderId, o.id);
  }

  rejectOffer(riderId: string, offerId: string) {
    return this.dispatch.reject(riderId, offerId);
  }

  /**
   * The rider's view of a job they hold (§16.23). While the order is active
   * (plus the grace period) it shows the exact pins, landmarks, the customer's
   * live position when shared, and the route and time to the next stop; after
   * that the places are hidden again. Phone numbers never appear here: the
   * app asks for one through the call endpoint (§16.6). Never the code (§10.3).
   */
  async presentJob(o: OrderWithItems, riderId: string) {
    const open = !TERMINAL_FULFILMENT.includes(o.fulfilmentStatus) || (await this.contacts.windowOpen(o));
    const active = !TERMINAL_FULFILMENT.includes(o.fulfilmentStatus);
    const pickup = open ? await this.stop(o.pickupSnapshot as Snapshot | null) : null;
    const dropoff = open ? await this.stop(o.dropoffSnapshot as Snapshot | null) : null;
    if (open && o.assignedRiderId === riderId) {
      if (pickup) await this.contacts.logLocationView(o.id, riderId, 'RIDER', 'PICKUP');
      if (dropoff) await this.contacts.logLocationView(o.id, riderId, 'RIDER', 'DROPOFF');
    }
    const live = active && o.fulfilmentMethod === 'DELIVERY' ? await this.geo.customerLiveLocation(o.id) : null;
    if (live) await this.contacts.logLocationView(o.id, riderId, 'RIDER', 'CUSTOMER_LIVE');
    const next = !active ? null : o.fulfilmentStatus === 'PICKED_UP' ? (live?.location ?? dropoff?.location) : pickup?.location;
    return {
      orderId: o.id,
      number: o.number,
      type: o.type,
      fulfilmentStatus: o.fulfilmentStatus,
      assignmentStatus: o.assignmentStatus,
      version: o.version,
      pickup,
      dropoff,
      customerLive: live ? { location: live.location, accuracyMeters: live.accuracyMeters, locationAt: live.locationAt.toISOString() } : null,
      route: next ? await this.routeFrom(riderId, next, o) : null,
      arrivedAtPickupAt: o.arrivedAtPickupAt?.toISOString() ?? null,
      arrivedAtDropoffAt: o.arrivedAtDropoffAt?.toISOString() ?? null,
      issues: active ? await this.exceptions.riderView(o.id) : [],
      canCall: open,
      items: o.items
        .filter((i) => i.status === 'ACTIVE')
        .map((i) => ({
          name: { fr: i.nameFr, en: i.nameEn },
          quantity: i.quantity,
          options: [...((i.variant as { options?: { value: string }[] } | null)?.options ?? []).map((x) => x.value), ...(i.options as { nameFr: string }[]).map((x) => x.nameFr)].join(', '),
        })),
      amountToCollect: o.paymentMethod === 'CASH' && o.paymentStatus === 'UNPAID' ? money(o.totalMinor + o.adjustmentsMinor, o.currency) : null,
      estimatedReadyAt: o.estimatedReadyAt?.toISOString() ?? null,
      ageCheckRequired: o.ageCheckRequired,
      ageChecked: o.ageCheckedAt !== null,
      proofPhotoRequired: await this.proofRequired(o),
      proofPhoto: o.proofPhotoKey !== null,
      handoverVerified: o.handoverVerifiedAt !== null,
    };
  }

  /** A stop without its phone number; the zone outline and centre when only a zone was given. */
  private async stop(s: Snapshot | null) {
    if (!s) return null;
    const approximate = isApproximate(s);
    const areaId = s.neighbourhoodId ?? s.zoneId;
    const area: GeoJsonMultiPolygon | null = approximate ? await this.geo.zoneArea(areaId) : null;
    const location = approximate ? ((await this.geo.zoneCentre(areaId)) ?? s.location) : s.location;
    return { location, landmark: s.landmark, quartier: s.quartier, details: s.details, name: s.storeName ?? s.contactName, zoneName: s.zoneName, approximate, area };
  }

  /** Road distance and time from the rider's last position (MapsProvider, flagged straight-line fallback). */
  private async routeFrom(riderId: string, to: LatLng, o: Order) {
    const here = (await this.geo.riderLocations([riderId])).get(riderId);
    if (!here) return null;
    try {
      const r = await this.routing.route(here, to, 'MOTO', { countryCode: o.countryCode, cityId: o.cityId });
      return { distanceMeters: r.distanceMeters, durationSeconds: r.durationSeconds, fallback: r.fallback };
    } catch {
      return null;
    }
  }

  /**
   * Before accepting (§16.23): areas, distances, time and earnings only; no
   * exact pin, no name, no phone.
   */
  private async presentOffer(offer: DispatchOffer, o: OrderWithItems, here: LatLng | null) {
    const pickup = o.pickupSnapshot as Snapshot | null;
    const dropoff = o.dropoffSnapshot as Snapshot | null;
    const quote = await this.prisma.quote.findUnique({ where: { id: o.quoteId }, select: { distanceMeters: true } });
    const distance = offer.distanceMeters ?? (here && pickup ? Math.round(await this.geo.distanceMeters(here, pickup.location)) : null);
    const pay = (o.pricing as { partner?: { riderPay?: { amountMinor: string; currency: string } | null } }).partner?.riderPay ?? null;
    return {
      id: offer.id,
      orderId: offer.orderId,
      expiresAt: offer.expiresAt.toISOString(),
      preview: {
        type: o.type,
        storeName: pickup?.storeName ?? null,
        pickupArea: pickup ? pickup.quartier || pickup.zoneName.fr : null,
        dropoffArea: dropoff ? dropoff.quartier || dropoff.zoneName.fr : null,
        distanceToPickupMeters: distance,
        etaToPickupSeconds: offer.etaSeconds,
        tripDistanceMeters: quote?.distanceMeters ?? null,
        earnings: pay,
        itemCount: o.items.filter((i) => i.status === 'ACTIVE').reduce((n, i) => n + i.quantity, 0),
        ageCheckRequired: o.ageCheckRequired,
        amountToCollect: o.paymentMethod === 'CASH' && o.paymentStatus === 'UNPAID' ? money(o.totalMinor + o.adjustmentsMinor, o.currency) : null,
      },
    };
  }

  private actor(riderId: string): Actor {
    return { type: 'RIDER', id: riderId };
  }
}

const CLOCK_SKEW_MS = 60_000; // not-a-rule: tolerated phone clock drift for position timestamps
