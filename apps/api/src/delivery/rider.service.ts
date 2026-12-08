import { Injectable } from '@nestjs/common';
import { badRequest, conflict, forbidden } from '../common/errors';
import type { DispatchOffer, Order } from '../generated/prisma/client';
import { GeoRepository } from '../geo/geo.repository';
import { HandoverService } from '../orders/handover.service';
import { OrdersService, orderInclude, type OrderWithItems } from '../orders/orders.service';
import { OrderStateService, type Actor } from '../orders/state/order-state.service';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import { DispatchService } from './dispatch.service';
import { ProofPhotoService } from './proof-photo.service';

const money = (amountMinor: bigint, currency: string) => ({ amountMinor: amountMinor.toString(), currency });

/**
 * The rider app's server side (§9, §12.3, §16.9): availability, positions,
 * offers, the active job, pickup, handover with the customer's code, proof
 * photo, failure and (only if cash on delivery is on) cash collected.
 * Rider-facing answers never contain the delivery code (§10.3).
 */
@Injectable()
export class RiderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoRepository,
    private readonly dispatch: DispatchService,
    private readonly orders: OrdersService,
    private readonly state: OrderStateService,
    private readonly handover: HandoverService,
    private readonly rules: RulesService,
    private readonly proofs: ProofPhotoService,
  ) {}

  async status(riderId: string) {
    const [presence, cityId] = await Promise.all([this.prisma.riderPresence.findUnique({ where: { userId: riderId } }), this.dispatch.riderCity(riderId)]);
    const freshness = await this.dispatch.locationFreshness(cityId);
    const active = await this.dispatch.activeJobOf(riderId);
    const offers = await this.prisma.dispatchOffer.findMany({ where: { riderId, outcome: 'PENDING', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'asc' } });
    const offerOrders = await this.prisma.order.findMany({ where: { id: { in: offers.map((o) => o.orderId) } }, include: orderInclude });
    const byId = new Map(offerOrders.map((o) => [o.id, o]));
    const presentedOffers = [];
    for (const offer of offers) {
      const o = byId.get(offer.orderId);
      // An offer made for an older assignment version can no longer be accepted.
      if (o && o.assignmentStatus === 'OFFERED' && o.assignmentVersion === offer.assignmentVersion) presentedOffers.push(await this.presentOffer(offer, o));
    }
    return {
      availability: presence?.availability ?? 'OFFLINE',
      cityId,
      locationAt: presence?.locationAt?.toISOString() ?? null,
      stale: this.dispatch.isStale(presence?.locationAt ?? null, freshness),
      activeJob: active ? await this.presentJob(await this.orders.get(active.id)) : null,
      offers: presentedOffers,
    };
  }

  async setAvailability(riderId: string, availability: 'ONLINE' | 'OFFLINE') {
    const cityId = await this.dispatch.riderCity(riderId);
    if (!cityId) throw forbidden('RIDER_NOT_ELIGIBLE');
    await this.prisma.riderPresence.upsert({
      where: { userId: riderId },
      create: { userId: riderId, cityId, availability, availabilityAt: new Date() },
      update: { cityId, availability, availabilityAt: new Date() },
    });
    return this.status(riderId);
  }

  /** Keeps the newest fix only (history and live tracking arrive in step 1.7). */
  async locations(riderId: string, points: { lat: number; lng: number; accuracyMeters?: number | null; at: string }[]) {
    const now = Date.now();
    const valid = points.map((p) => ({ ...p, when: new Date(p.at) })).filter((p) => p.when.getTime() <= now + CLOCK_SKEW_MS);
    if (valid.length === 0) throw badRequest('LOCATION_IN_FUTURE');
    const newest = valid.reduce((a, b) => (b.when > a.when ? b : a));
    await this.prisma.riderPresence.upsert({ where: { userId: riderId }, create: { userId: riderId, cityId: await this.dispatch.riderCity(riderId) }, update: {} });
    await this.geo.setRiderLocation(riderId, { lat: newest.lat, lng: newest.lng }, newest.accuracyMeters ?? null, newest.when);
    const presence = await this.prisma.riderPresence.findUniqueOrThrow({ where: { userId: riderId } });
    return { locationAt: presence.locationAt?.toISOString() ?? null };
  }

  private async myJob(riderId: string, orderId: string): Promise<OrderWithItems> {
    const o = await this.orders.get(orderId);
    if (o.assignedRiderId !== riderId) throw forbidden('ACTOR_NOT_ALLOWED');
    return o;
  }

  async job(riderId: string, orderId: string) {
    return this.presentJob(await this.myJob(riderId, orderId));
  }

  async pickup(riderId: string, orderId: string, version?: number) {
    await this.myJob(riderId, orderId);
    await this.state.transition(orderId, { machine: 'FULFILMENT', to: 'PICKED_UP', actor: this.actor(riderId), reason: null, expectedVersion: version });
    return this.job(riderId, orderId);
  }

  async fail(riderId: string, orderId: string, reason: string) {
    await this.myJob(riderId, orderId);
    await this.state.transition(orderId, { machine: 'FULFILMENT', to: 'FAILED', actor: this.actor(riderId), reason });
    return this.presentJob(await this.orders.get(orderId));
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

  async presentJob(o: OrderWithItems) {
    return {
      orderId: o.id,
      number: o.number,
      type: o.type,
      fulfilmentStatus: o.fulfilmentStatus,
      assignmentStatus: o.assignmentStatus,
      version: o.version,
      pickup: (o.pickupSnapshot as never) ?? null,
      dropoff: (o.dropoffSnapshot as never) ?? null,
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

  private async presentOffer(offer: DispatchOffer, o: OrderWithItems) {
    return { id: offer.id, orderId: offer.orderId, expiresAt: offer.expiresAt.toISOString(), job: await this.presentJob(o) };
  }

  private actor(riderId: string): Actor {
    return { type: 'RIDER', id: riderId };
  }
}

const CLOCK_SKEW_MS = 60_000; // not-a-rule: tolerated phone clock drift for position timestamps
