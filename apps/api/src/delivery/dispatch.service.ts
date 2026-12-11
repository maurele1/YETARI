import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { assertCan, type Principal } from '../auth/principal';
import { AppError, conflict, notFound } from '../common/errors';
import type { Order, Prisma } from '../generated/prisma/client';
import { CapacityService, loadOf } from '../orders/capacity.service';
import { OrderEvents } from '../orders/order-events';
import { OFFER_TIMEOUT, OrderStateService, type Actor } from '../orders/state/order-state.service';
import { TERMINAL_FULFILMENT } from '../orders/state/transitions';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';

type Tx = Prisma.TransactionClient;
const MS_PER_SECOND = 1000; // not-a-rule: unit conversion
const SYSTEM: Actor = { type: 'SYSTEM', id: null };

/** Maps a failed accept guard to a clear error for the rider app (§9: "offer rejected with a clear error"). */
const ACCEPT_ERRORS: Record<string, string> = { pendingOfferForActor: 'OFFER_NOT_AVAILABLE', riderHasNoActiveJob: 'RIDER_HAS_ACTIVE_JOB', dispatchPrerequisites: 'OFFER_NOT_AVAILABLE' };

/**
 * Offers and assignment (§9): manual dispatch by operations, accept, reject
 * and time-out. The automatic dispatcher (AutoDispatchService) makes offers on
 * the same records. Accepting is atomic: the order row is locked, the offer
 * must be the rider's own, pending, unexpired and made for the current
 * assignment version, and the rider must have no active job (also guaranteed
 * by a partial unique index on the order table). Only APPROVED riders with no
 * expired document receive offers (§16.5).
 */
@Injectable()
export class DispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly state: OrderStateService,
    private readonly rules: RulesService,
    private readonly audit: AuditService,
    private readonly events: OrderEvents,
    private readonly capacity: CapacityService,
  ) {}

  /** A rider's city: their active RIDER membership. */
  async riderCity(riderId: string): Promise<string | null> {
    const m = await this.prisma.membership.findFirst({ where: { userId: riderId, role: 'RIDER', status: 'ACTIVE', scopeType: 'CITY' }, select: { scopeId: true } });
    return m?.scopeId ?? null;
  }

  async locationFreshness(cityId: string | null): Promise<number> {
    return (await this.rules.get('dispatch.locationFreshness', cityId ? { cityId } : {})).value as number;
  }

  isStale(locationAt: Date | null, freshnessSeconds: number, now = new Date()): boolean {
    return !locationAt || now.getTime() - locationAt.getTime() > freshnessSeconds * MS_PER_SECOND;
  }

  /**
   * Manual dispatch (§9 "admin overrides go through the same constraints and
   * require an audit reason"): the rider must be an active rider of the
   * order's city, online, with a fresh position and no active job.
   */
  async offerByHand(p: Principal, orderId: string, riderId: string, reason: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw notFound('ORDER_NOT_FOUND');
    assertCan(p, 'dispatch.EDIT', { countryCode: order.countryCode, cityId: order.cityId });
    await this.assertRiderAvailable(riderId, order);
    const staff: Actor = { type: 'SUPPORT', id: p.userId };
    const timeout = (await this.rules.get('dispatch.manualOfferTimeout', order.dropoffZoneId ? { zoneId: order.dropoffZoneId } : { cityId: order.cityId })).value as number;

    const { updated, offer } = await this.prisma.$transaction(async (tx) => {
      let o = await this.lockOrder(tx, orderId);
      if (o.assignmentStatus === 'OFFERED') o = await this.state.transition(o.id, { machine: 'ASSIGNMENT', to: 'EXPIRED', actor: SYSTEM, reason: 'MANUAL_REDISPATCH' }, tx);
      if (o.assignmentStatus === 'ASSIGNED') o = await this.state.transition(o.id, { machine: 'ASSIGNMENT', to: 'RELEASED', actor: staff, reason }, tx);
      o = await this.state.transition(o.id, { machine: 'ASSIGNMENT', to: 'OFFERED', actor: staff, reason }, tx);
      const created = await tx.dispatchOffer.create({
        data: { orderId: o.id, riderId, assignmentVersion: o.assignmentVersion, offeredBy: p.userId, reason, expiresAt: new Date(Date.now() + timeout * MS_PER_SECOND) },
      });
      await this.audit.record({ actorId: p.userId, action: 'order.manual_offer', targetType: 'order', targetId: o.id, before: { assignmentStatus: order.assignmentStatus, assignedRiderId: order.assignedRiderId }, after: { offeredTo: riderId, offerId: created.id }, reason }, tx);
      return { updated: o, offer: created };
    });
    this.state.announce(updated, 'ASSIGNMENT:OFFERED', order.assignedRiderId);
    this.events.offerMade({ offerId: offer.id, orderId: offer.orderId, riderId: offer.riderId, expiresAt: offer.expiresAt });
    return offer;
  }

  /** Operations take a job back from a rider before pickup, with a reason (§9); it returns to the manual queue. */
  async release(p: Principal, orderId: string, reason: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw notFound('ORDER_NOT_FOUND');
    assertCan(p, 'dispatch.EDIT', { countryCode: order.countryCode, cityId: order.cityId });
    const staff: Actor = { type: 'SUPPORT', id: p.userId };
    const updated = await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, orderId);
      const to = o.assignmentStatus === 'OFFERED' ? 'EXPIRED' : 'RELEASED';
      const actor = to === 'EXPIRED' ? SYSTEM : staff;
      const r = await this.state.transition(o.id, { machine: 'ASSIGNMENT', to, actor, reason }, tx);
      await this.audit.record({ actorId: p.userId, action: 'order.dispatch_released', targetType: 'order', targetId: o.id, before: { assignmentStatus: o.assignmentStatus, assignedRiderId: o.assignedRiderId }, after: { assignmentStatus: r.assignmentStatus }, reason }, tx);
      return r;
    });
    this.state.announce(updated, `ASSIGNMENT:${updated.assignmentStatus}`, order.assignedRiderId);
    return updated;
  }

  async accept(riderId: string, offerId: string): Promise<Order> {
    const offer = await this.ownOffer(riderId, offerId);
    if (offer.expiresAt <= new Date()) {
      await this.timeOut(offer.orderId, offer.assignmentVersion);
      throw conflict('OFFER_EXPIRED');
    }
    // The presence row is the per-rider lock taken by the accept (one active delivery per rider).
    await this.prisma.riderPresence.upsert({ where: { userId: riderId }, create: { userId: riderId }, update: {} });
    try {
      const o = await this.state.transition(offer.orderId, { machine: 'ASSIGNMENT', to: 'ASSIGNED', actor: { type: 'RIDER', id: riderId }, reason: null });
      return o;
    } catch (e) {
      throw this.acceptError(e);
    }
  }

  async reject(riderId: string, offerId: string): Promise<void> {
    const offer = await this.ownOffer(riderId, offerId);
    try {
      await this.state.transition(offer.orderId, { machine: 'ASSIGNMENT', to: 'EXPIRED', actor: { type: 'RIDER', id: riderId }, reason: 'REJECTED_BY_RIDER' });
    } catch (e) {
      throw this.acceptError(e);
    }
  }

  /** An offer whose time ran out: the order goes back to the manual queue (the timer job arrives in step 1.7). */
  async timeOut(orderId: string, assignmentVersion: number) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId }, select: { assignmentStatus: true, assignmentVersion: true } });
    if (!o || o.assignmentStatus !== 'OFFERED' || o.assignmentVersion !== assignmentVersion) return;
    try {
      await this.state.transition(orderId, { machine: 'ASSIGNMENT', to: 'EXPIRED', actor: SYSTEM, reason: OFFER_TIMEOUT });
    } catch {
      // Already changed by someone else: nothing to do.
    }
  }

  /** Riders with no active job. */
  async activeJobOf(riderId: string, db: Tx | PrismaService = this.prisma) {
    return db.order.findFirst({ where: { assignedRiderId: riderId, assignmentStatus: 'ASSIGNED', fulfilmentStatus: { notIn: [...TERMINAL_FULFILMENT] } }, orderBy: { createdAt: 'desc' } });
  }

  /** Why a rider may not receive jobs (§16.5), or null: approval and documents. */
  async approvalProblem(riderId: string): Promise<'RIDER_NOT_APPROVED' | 'RIDER_DOCUMENTS_EXPIRED' | null> {
    const profile = await this.prisma.riderProfile.findUnique({ where: { userId: riderId }, select: { status: true } });
    if (profile?.status !== 'APPROVED') return 'RIDER_NOT_APPROVED';
    const expired = await this.prisma.riderDocument.count({ where: { userId: riderId, expiresAt: { lte: new Date() } } });
    return expired > 0 ? 'RIDER_DOCUMENTS_EXPIRED' : null;
  }

  /**
   * Operations approve, suspend or deactivate a rider with a reason (§16.5).
   * The full onboarding (applications, eligibility rules, waivers, documents)
   * arrives with step 1.9; a rider who stops being APPROVED goes offline and
   * loses any pending offer at once.
   */
  async setRiderStatus(p: Principal, riderId: string, status: 'APPROVED' | 'SUSPENDED' | 'DEACTIVATED' | 'REJECTED', reason: string) {
    const cityId = await this.riderCity(riderId);
    if (!cityId) throw notFound('RIDER_NOT_FOUND');
    const city = await this.prisma.city.findUniqueOrThrow({ where: { id: cityId }, select: { countryCode: true } });
    assertCan(p, 'riders.EDIT', { countryCode: city.countryCode, cityId });
    const before = await this.prisma.riderProfile.findUnique({ where: { userId: riderId } });
    const profile = await this.prisma.$transaction(async (tx) => {
      const row = await tx.riderProfile.upsert({
        where: { userId: riderId },
        create: { userId: riderId, status, statusReason: reason, statusChangedBy: p.userId, statusChangedAt: new Date() },
        update: { status, statusReason: reason, statusChangedBy: p.userId, statusChangedAt: new Date() },
      });
      if (status !== 'APPROVED') await tx.riderPresence.updateMany({ where: { userId: riderId }, data: { availability: 'OFFLINE', availabilityAt: new Date() } });
      await this.audit.record({ actorId: p.userId, action: 'rider.status_changed', targetType: 'user', targetId: riderId, before: { status: before?.status ?? null }, after: { status }, reason }, tx);
      return row;
    });
    if (status !== 'APPROVED') await this.withdrawOffers(riderId, 'RIDER_NOT_APPROVED');
    return profile;
  }

  /** Vehicle and equipment (§16.28), audited; pending offers the new vehicle cannot carry are withdrawn. */
  async setRiderVehicle(p: Principal, riderId: string, input: { vehicleType: string; equipment: string[]; reason: string }) {
    const cityId = await this.riderCity(riderId);
    if (!cityId) throw notFound('RIDER_NOT_FOUND');
    const city = await this.prisma.city.findUniqueOrThrow({ where: { id: cityId }, select: { countryCode: true } });
    assertCan(p, 'riders.EDIT', { countryCode: city.countryCode, cityId });
    const equipment = [...new Set(input.equipment)].sort();
    const before = await this.prisma.riderProfile.findUnique({ where: { userId: riderId } });
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.riderProfile.upsert({ where: { userId: riderId }, create: { userId: riderId, vehicleType: input.vehicleType, equipment }, update: { vehicleType: input.vehicleType, equipment } });
      await this.audit.record(
        { actorId: p.userId, action: 'rider.vehicle_changed', targetType: 'user', targetId: riderId, before: before ? { vehicleType: before.vehicleType, equipment: before.equipment } : null, after: { vehicleType: r.vehicleType, equipment: r.equipment }, reason: input.reason },
        tx,
      );
      return r;
    });
    await this.withdrawOffers(riderId, 'RIDER_VEHICLE_CHANGED');
    return { id: row.userId, vehicleType: row.vehicleType, equipment: row.equipment };
  }

  /** The rider's pending offers end now (gone offline, suspended); the dispatcher moves on to someone else. */
  async withdrawOffers(riderId: string, reason: string) {
    const pending = await this.prisma.dispatchOffer.findMany({ where: { riderId, outcome: 'PENDING' } });
    for (const offer of pending) {
      const o = await this.prisma.order.findUnique({ where: { id: offer.orderId }, select: { assignmentStatus: true, assignmentVersion: true, version: true } });
      if (o?.assignmentStatus !== 'OFFERED' || o.assignmentVersion !== offer.assignmentVersion) continue;
      try {
        await this.state.transition(offer.orderId, { machine: 'ASSIGNMENT', to: 'EXPIRED', actor: SYSTEM, reason, expectedVersion: o.version });
      } catch {
        // The order moved on already.
      }
    }
  }

  private async assertRiderAvailable(riderId: string, order: Order) {
    const cityId = order.cityId;
    const city = await this.riderCity(riderId);
    if (city !== cityId) throw conflict('RIDER_NOT_ELIGIBLE');
    const problem = await this.approvalProblem(riderId);
    if (problem) throw conflict(problem);
    // Manual dispatch obeys the same capacity rules as automatic offers (§9, §16.28).
    const profile = await this.prisma.riderProfile.findUnique({ where: { userId: riderId }, select: { vehicleType: true, equipment: true } });
    const scope = order.pickupZoneId ? { zoneId: order.pickupZoneId } : { cityId };
    if (!profile || !(await this.capacity.riderCanCarry(profile, loadOf(order), scope))) {
      throw conflict('RIDER_VEHICLE_TOO_SMALL', { vehicleType: profile?.vehicleType ?? null, sizeClass: order.sizeClass, weightGrams: order.weightGrams, equipment: order.equipment });
    }
    const presence = await this.prisma.riderPresence.findUnique({ where: { userId: riderId } });
    if (!presence || presence.availability !== 'ONLINE') throw conflict('RIDER_OFFLINE');
    if (this.isStale(presence.locationAt, await this.locationFreshness(cityId))) throw conflict('RIDER_LOCATION_STALE');
    if (await this.activeJobOf(riderId)) throw conflict('RIDER_HAS_ACTIVE_JOB');
  }

  private async ownOffer(riderId: string, offerId: string) {
    const offer = await this.prisma.dispatchOffer.findUnique({ where: { id: offerId } });
    // Another rider's offer looks like a missing one.
    if (!offer || offer.riderId !== riderId) throw notFound('OFFER_NOT_FOUND');
    if (offer.outcome !== 'PENDING') throw conflict('OFFER_NOT_AVAILABLE');
    return offer;
  }

  private async lockOrder(tx: Tx, orderId: string): Promise<Order> {
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`;
    const o = await tx.order.findUnique({ where: { id: orderId } });
    if (!o) throw notFound('ORDER_NOT_FOUND');
    return o;
  }

  private acceptError(e: unknown): unknown {
    if (e instanceof AppError) {
      const body = e.getResponse() as { code?: string; guard?: string };
      if (body.code === 'TRANSITION_PREREQUISITE' && body.guard && ACCEPT_ERRORS[body.guard]) return conflict(ACCEPT_ERRORS[body.guard] as string);
      if (body.code === 'TRANSITION_NOT_ALLOWED') return conflict('OFFER_NOT_AVAILABLE');
    }
    return e;
  }
}
