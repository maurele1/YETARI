import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import type { Order, Prisma } from '../../generated/prisma/client';
import { AssignmentStatus, FulfilmentStatus, PaymentStatus, PrescriptionStatus, type Fault, type OrderMachine } from '../../generated/prisma/enums';
import { CancellationService } from '../cancellation/cancellation.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RulesService } from '../../rules/rules.service';
import { StockService } from '../../catalogue/stock.service';
import { OrderEvents } from '../order-events';
import { findTransitions, MACHINE_FIELD, TERMINAL_FULFILMENT, type ActorType, type Guard, type Transition } from './transitions';

export interface Actor {
  type: ActorType;
  /** User id; null for SYSTEM. */
  id: string | null;
}

export interface TransitionRequest {
  machine: OrderMachine;
  to: string;
  actor: Actor;
  reason?: string | null;
  /** Optimistic concurrency: refuse when the order changed since the caller read it (§12.4). */
  expectedVersion?: number;
  /** PREPARING: preparation time announced by the merchant (§5.2); the store average when absent. */
  prepMinutes?: number;
  /** CANCELLED / FAILED: coded reason (e.g. RECIPIENT_UNREACHABLE), support's fault decision and fee waiver (§16.26). */
  reasonCode?: string | null;
  fault?: Fault | null;
  waiveFee?: boolean;
}

type Tx = Prisma.TransactionClient;

const STATES: Record<OrderMachine, readonly string[]> = {
  FULFILMENT: Object.values(FulfilmentStatus),
  PAYMENT: Object.values(PaymentStatus),
  ASSIGNMENT: Object.values(AssignmentStatus),
  PRESCRIPTION: Object.values(PrescriptionStatus),
};

const FULFILMENT_RANK: readonly string[] = ['CREATED', 'PLACED', 'MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP'];
export const MERCHANT_ACCEPTANCE_TIMEOUT = 'MERCHANT_ACCEPTANCE_TIMEOUT';
export const OFFER_TIMEOUT = 'OFFER_TIMEOUT';
const MS_PER_MINUTE = 60_000; // not-a-rule: unit conversion

/**
 * The only code that changes fulfilment, payment, assignment and prescription
 * statuses (§2A.3, §5). Each change locks the order row, checks the transition
 * table, the actor and the prerequisites, bumps the order version and appends
 * an OrderEvent in the same transaction (§5.6). Follow-on effects (refund flow
 * on cancellation, assignment release, placing a paid order) are transitions
 * too, recorded as SYSTEM events.
 */
@Injectable()
export class OrderStateService {
  private readonly log = new Logger(OrderStateService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
    private readonly audit: AuditService,
    private readonly stock: StockService,
    private readonly events: OrderEvents,
    private readonly cancellation: CancellationService,
  ) {}

  /** With a caller's transaction, the caller announces the change after commit (`announce`). */
  async transition(orderId: string, req: TransitionRequest, tx?: Tx): Promise<Order> {
    if (tx) return this.inTx(tx, orderId, req);
    const seen: { riderBefore: string | null } = { riderBefore: null };
    const o = await this.prisma.$transaction((t) => this.inTx(t, orderId, req, seen));
    // A rider who just lost the job (release, cancellation) still hears about it.
    this.announce(o, `${req.machine}:${req.to}`, seen.riderBefore);
    return o;
  }

  /** Live hint and listeners, after commit (§12.4). */
  announce(o: Pick<Order, 'id' | 'version' | 'customerId' | 'storeId' | 'assignedRiderId' | 'cityId'>, change: string, extraRiderId?: string | null) {
    this.events.changed({ orderId: o.id, version: o.version, customerId: o.customerId, storeId: o.storeId, cityId: o.cityId, assignedRiderId: o.assignedRiderId ?? extraRiderId ?? null, change });
  }

  /** First event of every order (§5.6): NONE → CREATED. */
  async recordCreation(tx: Tx, order: Order, actor: Actor): Promise<void> {
    await tx.orderEvent.create({
      data: { orderId: order.id, machine: 'FULFILMENT', actorType: actor.type, actorId: actor.id, fromState: 'NONE', toState: order.fulfilmentStatus, reason: null },
    });
  }

  private async lock(tx: Tx, orderId: string): Promise<Order> {
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order) throw notFound('ORDER_NOT_FOUND');
    return order;
  }

  private async inTx(tx: Tx, orderId: string, req: TransitionRequest, seen?: { riderBefore: string | null }): Promise<Order> {
    if (!STATES[req.machine]?.includes(req.to)) throw badRequest('STATE_INVALID');
    let order = await this.lock(tx, orderId);
    if (seen) seen.riderBefore = order.assignedRiderId;
    if (req.expectedVersion !== undefined && req.expectedVersion !== order.version) throw conflict('VERSION_CONFLICT', { version: order.version });
    order = await this.apply(tx, order, req);
    return this.cascade(tx, order, req);
  }

  private async apply(tx: Tx, order: Order, req: TransitionRequest): Promise<Order> {
    const field = MACHINE_FIELD[req.machine];
    const from = order[field] as string;
    const rows = findTransitions(req.machine, from, req.to);
    if (rows.length === 0) throw conflict('TRANSITION_NOT_ALLOWED', { machine: req.machine, from, to: req.to });
    const forActor = rows.filter((r) => r.actors.includes(req.actor.type));
    if (forActor.length === 0) throw forbidden('ACTOR_NOT_ALLOWED', { machine: req.machine, from, to: req.to });
    let failed: Guard | null = null;
    let passed: Transition<string> | null = null;
    for (const row of forActor) {
      const bad = await this.firstFailingGuard(tx, order, row, req);
      if (!bad) {
        passed = row;
        break;
      }
      failed ??= bad;
    }
    if (!passed) throw conflict('TRANSITION_PREREQUISITE', { machine: req.machine, from, to: req.to, guard: failed });

    const data: Prisma.OrderUpdateInput = { [field]: req.to, version: { increment: 1 } };
    if (req.machine === 'ASSIGNMENT') {
      data.assignmentVersion = { increment: 1 };
      if (req.to === 'ASSIGNED') data.assignedRiderId = req.actor.id;
      if (req.to === 'RELEASED' || req.to === 'UNASSIGNED') data.assignedRiderId = null;
    }
    if (req.machine === 'FULFILMENT' && req.to === 'PREPARING') data.estimatedReadyAt = new Date(Date.now() + (await this.prepMinutes(tx, order, req.prepMinutes)) * MS_PER_MINUTE);
    if (req.machine === 'FULFILMENT' && req.to === 'READY_FOR_PICKUP') data.estimatedReadyAt = new Date();
    const updated = await tx.order.update({ where: { id: order.id }, data });
    let stockConsumed = false;
    if (req.machine === 'FULFILMENT' && (req.to === 'CANCELLED' || req.to === 'FAILED')) {
      const { decision } = await this.cancellation.settle(tx, order, { kind: req.to, actor: req.actor, reasonCode: req.reasonCode ?? this.codeOf(req.reason), reason: req.reason, fault: req.fault, waiveFee: req.waiveFee });
      stockConsumed = decision.stockConsumed;
    }
    await tx.orderEvent.create({
      data: { orderId: order.id, machine: req.machine, actorType: req.actor.type, actorId: req.actor.id, fromState: from, toState: req.to, reason: req.reason?.trim() || null },
    });
    if (req.machine === 'ASSIGNMENT') await this.offerEffects(tx, order, req);
    if (req.machine === 'FULFILMENT') return this.stockEffects(tx, updated, req.to, stockConsumed);
    return updated;
  }

  private async prepMinutes(tx: Tx, order: Order, announced: number | undefined): Promise<number> {
    if (announced !== undefined) return announced;
    if (!order.storeId) return 0;
    const s = await tx.store.findUnique({ where: { id: order.storeId }, select: { avgPrepMinutes: true, busyExtraMinutes: true, status: true } });
    return s ? s.avgPrepMinutes + (s.status === 'BUSY' ? s.busyExtraMinutes : 0) : 0;
  }

  /**
   * Offers follow the assignment (§9): the rider's own offer becomes ACCEPTED or
   * REJECTED; every other pending offer of the order is INVALIDATED, so an older
   * offer can never be accepted after a reassignment.
   */
  private async offerEffects(tx: Tx, order: Order, req: TransitionRequest) {
    const now = new Date();
    if (req.actor.type === 'RIDER' && req.actor.id && (req.to === 'ASSIGNED' || req.to === 'EXPIRED')) {
      await tx.dispatchOffer.updateMany({
        where: { orderId: order.id, riderId: req.actor.id, outcome: 'PENDING', assignmentVersion: order.assignmentVersion },
        data: { outcome: req.to === 'ASSIGNED' ? 'ACCEPTED' : 'REJECTED', respondedAt: now },
      });
    }
    const timedOut = req.actor.type === 'SYSTEM' && req.to === 'EXPIRED' && req.reason === OFFER_TIMEOUT;
    await tx.dispatchOffer.updateMany({ where: { orderId: order.id, outcome: 'PENDING' }, data: { outcome: timedOut ? 'TIMEOUT' : 'INVALIDATED', respondedAt: now } });
  }

  /**
   * Stock follows the order (§16.15): reserved when PLACED (fails with
   * OUT_OF_STOCK, rolling the whole change back), sold at handover, released on
   * cancellation. Open missing-item requests end with the order.
   */
  private async stockEffects(tx: Tx, order: Order, to: string, consumed = false): Promise<Order> {
    if (to === 'PLACED') await this.stock.reserveForOrder(tx, order.id);
    if (to === 'PICKED_UP' || to === 'COLLECTED') await this.stock.sellForOrder(tx, order.id);
    // Meals already prepared are not put back on sale (§16.26).
    if (to === 'CANCELLED' && consumed) await this.stock.sellForOrder(tx, order.id, 'PREPARED_NOT_COLLECTED');
    if (to === 'CANCELLED' && !consumed) await this.stock.releaseForOrder(tx, order.id, 'ORDER_CANCELLED');
    if (to === 'CANCELLED' || to === 'FAILED' || to === 'DELIVERED' || to === 'COLLECTED') {
      const voided = await tx.changeRequest.updateMany({ where: { orderId: order.id, status: 'PENDING' }, data: { status: 'VOID' } });
      if (voided.count > 0 || order.pendingCustomerConfirmation) return tx.order.update({ where: { id: order.id }, data: { pendingCustomerConfirmation: false } });
    }
    return order;
  }

  /** Follow-on transitions in the same transaction, each audited as a SYSTEM event. */
  private async cascade(tx: Tx, order: Order, req: TransitionRequest): Promise<Order> {
    const system: Actor = { type: 'SYSTEM', id: null };
    let o = order;
    const step = async (machine: OrderMachine, to: string, reason: string) => {
      o = await this.apply(tx, o, { machine, to, actor: system, reason });
    };

    if (req.machine === 'FULFILMENT' && (req.to === 'CANCELLED' || req.to === 'FAILED')) {
      const settled = await tx.orderCancellation.findUnique({ where: { orderId: o.id }, select: { refundMinor: true } });
      if ((settled?.refundMinor ?? 0n) > 0n && (o.paymentStatus === 'SUCCEEDED' || o.paymentStatus === 'PARTIALLY_REFUNDED')) await step('PAYMENT', 'REFUND_PENDING', req.to === 'FAILED' ? 'ORDER_FAILED' : 'ORDER_CANCELLED');
    }
    if (req.machine === 'FULFILMENT' && req.to === 'CANCELLED') {
      if (o.assignmentStatus === 'ASSIGNED') await step('ASSIGNMENT', 'RELEASED', 'ORDER_CANCELLED');
      if (o.assignmentStatus === 'OFFERED') await step('ASSIGNMENT', 'EXPIRED', 'ORDER_CANCELLED');
      if (req.actor.type === 'SYSTEM' && req.reason === MERCHANT_ACCEPTANCE_TIMEOUT) await this.countMissedOrder(tx, o);
    }
    if (req.machine === 'FULFILMENT' && req.to === 'MERCHANT_ACCEPTED' && o.storeId) {
      await tx.store.update({ where: { id: o.storeId }, data: { missedInARow: 0 } });
    }
    // A paid order is placed automatically; parcels then skip the merchant states (§5.2).
    if (req.machine === 'PAYMENT' && req.to === 'SUCCEEDED' && o.fulfilmentStatus === 'CREATED') await step('FULFILMENT', 'PLACED', 'PAYMENT_SUCCEEDED');
    if (o.type === 'PARCEL' && o.fulfilmentStatus === 'PLACED' && (req.to === 'PLACED' || req.to === 'SUCCEEDED')) await step('FULFILMENT', 'READY_FOR_PICKUP', 'PARCEL_SKIPS_MERCHANT');
    return o;
  }

  /** §16.3: a store that lets N orders in a row expire is paused and support is alerted. */
  private async countMissedOrder(tx: Tx, order: Order) {
    if (!order.storeId) return;
    const store = await tx.store.update({ where: { id: order.storeId }, data: { missedInARow: { increment: 1 } } });
    const limit = (await this.rules.get('orders.missedOrdersAutoPause', { cityId: store.cityId })).value as number;
    if (store.missedInARow >= limit && store.status !== 'PAUSED') {
      await tx.store.update({ where: { id: store.id }, data: { status: 'PAUSED', autoPausedAt: new Date() } });
      await this.audit.record(
        { actorId: 'system', action: 'store.auto_paused', targetType: 'store', targetId: store.id, before: { status: store.status }, after: { status: 'PAUSED', missedInARow: store.missedInARow }, reason: MERCHANT_ACCEPTANCE_TIMEOUT },
        tx,
      );
      // Support alert channel (cases/notifications) arrives with §16.2; the audit entry and log are the alert until then.
      this.log.warn(`Store ${store.id} auto-paused after ${store.missedInARow} missed orders`);
    }
  }

  private async firstFailingGuard(tx: Tx, o: Order, row: Transition<string>, req: TransitionRequest): Promise<Guard | null> {
    const reason = req.reason?.trim();
    const isMerchantOrder = o.type !== 'PARCEL';
    for (const g of row.guards) {
      let ok: boolean;
      switch (g) {
        case 'paymentOkToPlace':
          ok = o.paymentStatus === 'SUCCEEDED' || (o.paymentMethod === 'CASH' && (o.fulfilmentMethod !== 'DELIVERY' || (await this.cashOnDelivery(o))));
          break;
        case 'merchantOrder':
          ok = isMerchantOrder;
          break;
        case 'parcelOrder':
          ok = !isMerchantOrder;
          break;
        case 'pharmacyChecksPassed':
          ok = o.type !== 'PHARMACY' || ((o.prescriptionStatus === 'NOT_REQUIRED' || o.prescriptionStatus === 'APPROVED') && o.availabilityConfirmed);
          break;
        case 'noPendingCustomerConfirmation':
          ok = !o.pendingCustomerConfirmation;
          break;
        case 'deliveryOrder':
          ok = o.fulfilmentMethod === 'DELIVERY';
          break;
        case 'pickupOrDineIn':
          ok = o.fulfilmentMethod === 'PICKUP' || o.fulfilmentMethod === 'DINE_IN';
          break;
        case 'pickupOrder':
          ok = o.fulfilmentMethod === 'PICKUP';
          break;
        case 'assignedToActor':
          ok = req.actor.type !== 'RIDER' || o.assignedRiderId === req.actor.id;
          break;
        case 'handoverVerifiedOrSupport':
          ok = req.actor.type === 'SUPPORT' ? Boolean(reason) : o.handoverVerifiedAt !== null;
          break;
        case 'paymentSucceeded':
          ok = o.paymentStatus === 'SUCCEEDED';
          break;
        case 'ageCheckDone':
          ok = !o.ageCheckRequired || o.ageCheckedAt !== null;
          break;
        case 'reasonRequired':
          ok = Boolean(reason);
          break;
        case 'reasonRequiredUnlessCustomer':
          ok = req.actor.type === 'CUSTOMER' || Boolean(reason);
          break;
        case 'cancellationPolicyAllows': {
          const { decision } = await this.cancellation.evaluate(o, { kind: req.to === 'FAILED' ? 'FAILED' : 'CANCELLED', actor: req.actor, reasonCode: req.reasonCode ?? this.codeOf(req.reason), fault: req.fault, waiveFee: req.waiveFee }, tx);
          // A clear answer instead of a generic prerequisite error: the person sees why (§16.26).
          if (!decision.allowed) throw conflict(decision.refusal, { stage: decision.stage });
          ok = true;
          break;
        }
        case 'cashPayment':
          ok = o.paymentMethod === 'CASH';
          break;
        case 'notPickedUp':
          ok = FULFILMENT_RANK.indexOf(o.fulfilmentStatus) < FULFILMENT_RANK.indexOf('PICKED_UP');
          break;
        case 'pendingOfferForActor':
          ok =
            req.actor.type !== 'RIDER' ||
            (req.actor.id !== null &&
              (await tx.dispatchOffer.count({ where: { orderId: o.id, riderId: req.actor.id, outcome: 'PENDING', assignmentVersion: o.assignmentVersion, expiresAt: { gt: new Date() } } })) > 0);
          break;
        case 'riderHasNoActiveJob':
          // The rider's presence row is locked first, so two accepts by one rider run one after the other.
          if (req.actor.id) await tx.$queryRaw`SELECT "userId" FROM "RiderPresence" WHERE "userId" = ${req.actor.id}::uuid FOR UPDATE`;
          ok = req.actor.id === null || (await tx.order.count({ where: { assignedRiderId: req.actor.id, assignmentStatus: 'ASSIGNED', fulfilmentStatus: { notIn: [...TERMINAL_FULFILMENT] }, id: { not: o.id } } })) === 0;
          break;
        case 'dispatchPrerequisites':
          ok =
            o.fulfilmentStatus !== 'CREATED' &&
            !TERMINAL_FULFILMENT.includes(o.fulfilmentStatus) &&
            o.fulfilmentStatus !== 'PICKED_UP' &&
            (o.paymentStatus === 'SUCCEEDED' || (o.paymentMethod === 'CASH' && (await this.cashOnDelivery(o)))) &&
            (o.type !== 'PHARMACY' || ((o.prescriptionStatus === 'NOT_REQUIRED' || o.prescriptionStatus === 'APPROVED') && o.availabilityConfirmed)) &&
            !o.pendingCustomerConfirmation;
          break;
      }
      if (!ok) return g;
    }
    return null;
  }

  /** System reasons are written as codes (e.g. MERCHANT_ACCEPTANCE_TIMEOUT); a coded reason is its own code. */
  private codeOf(reason: string | null | undefined): string | null {
    const r = reason?.trim() ?? '';
    return /^[A-Z][A-Z0-9_]{2,39}$/.test(r) ? r : null;
  }

  private async cashOnDelivery(o: Order): Promise<boolean> {
    const zoneId = o.dropoffZoneId ?? o.pickupZoneId;
    const r = await this.rules.get('flag.cashOnDelivery', zoneId ? { zoneId } : { cityId: o.cityId });
    return r.value === true;
  }
}
