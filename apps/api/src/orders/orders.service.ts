import { Injectable } from '@nestjs/common';
import { can, canActOnStore, hasMembership, type Principal } from '../auth/principal';
import { AppError, badRequest, conflict, forbidden, notFound } from '../common/errors';
import { Prisma, type ChangeRequest, type Order, type OrderItem } from '../generated/prisma/client';
import { presentChangeRequest } from './change-requests.service';
import { PrismaService } from '../prisma/prisma.service';
import { IdempotencyService, isUniqueViolation } from './idempotency.service';
import { presentLines, QuoteService, type ItemSnapshot } from './quote.service';
import { HandoverService } from './handover.service';
import { OrderStateService, type Actor } from './state/order-state.service';
import type { ActorType } from './state/transitions';

const PAGE = 20; // not-a-rule: list page size (§12.1)
const CREATED = 201; // not-a-rule: HTTP status
const ORDER_NUMBER_RADIX = 36; // not-a-rule: display format

export type OrderWithItems = Order & { items: OrderItem[]; changeRequests?: ChangeRequest[] };

/** What presenting an order needs. */
export const orderInclude = { items: { orderBy: { position: 'asc' } }, changeRequests: { orderBy: { createdAt: 'asc' } } } satisfies Prisma.OrderInclude;

const money = (amountMinor: bigint, currency: string) => ({ amountMinor: amountMinor.toString(), currency });

/** An address snapshot without its phone number (§16.6: numbers come one at a time from the call endpoint). */
function withoutPhone(j: unknown): Record<string, unknown> | null {
  if (!j) return null;
  return { ...(j as Record<string, unknown>), contactPhone: null };
}

/**
 * The order as the API returns it. Phone numbers in the addresses are shown
 * only to the customer who placed it (`contacts: true`); merchants, riders and
 * staff get them through the call endpoint, active orders only, logged (§16.6).
 */
export function presentOrder(o: OrderWithItems, opts: { contacts?: boolean } = {}) {
  return {
    id: o.id,
    number: o.number,
    quoteId: o.quoteId,
    type: o.type,
    fulfilmentMethod: o.fulfilmentMethod,
    storeId: o.storeId,
    fulfilmentStatus: o.fulfilmentStatus,
    paymentStatus: o.paymentStatus,
    assignmentStatus: o.assignmentStatus,
    prescriptionStatus: o.prescriptionStatus,
    paymentMethod: o.paymentMethod,
    items: o.items.map(
      (i): Omit<ItemSnapshot, 'productVersion' | 'variantVersion' | 'variantId'> & { id: string; variantId: string | null; status: string; replacesItemId: string | null } => ({
        id: i.id,
        productId: i.productId as string,
        variantId: i.variantId,
        variant: (i.variant as ItemSnapshot['variant']) ?? null,
        status: i.status,
        replacesItemId: i.replacesItemId,
        name: { fr: i.nameFr, en: i.nameEn },
        quantity: i.quantity,
        unitPrice: money(i.unitPriceMinor, o.currency),
        options: i.options as unknown as ItemSnapshot['options'],
        lineTotal: money(i.lineTotalMinor, o.currency),
        ageRestricted: i.ageRestricted,
      }),
    ),
    pickup: opts.contacts ? ((o.pickupSnapshot as Record<string, unknown> | null) ?? null) : withoutPhone(o.pickupSnapshot),
    dropoff: opts.contacts ? ((o.dropoffSnapshot as Record<string, unknown> | null) ?? null) : withoutPhone(o.dropoffSnapshot),
    lines: presentLines(o.lines),
    subtotal: money(o.subtotalMinor, o.currency),
    tip: money(o.tipMinor, o.currency),
    total: money(o.totalMinor, o.currency),
    parcel: (o.parcel as Record<string, unknown> | null) ?? null,
    ageCheckRequired: o.ageCheckRequired,
    ageChecked: o.ageCheckedAt !== null,
    missingItemDefault: o.missingItemDefault,
    adjustments: money(o.adjustmentsMinor, o.currency),
    amountDue: money(o.totalMinor + o.adjustmentsMinor, o.currency),
    pendingCustomerConfirmation: o.pendingCustomerConfirmation,
    changeRequests: (o.changeRequests ?? []).map((c) => presentChangeRequest(c, o.currency)),
    estimatedReadyAt: o.estimatedReadyAt?.toISOString() ?? null,
    handoverVerified: o.handoverVerifiedAt !== null,
    proofPhoto: o.proofPhotoKey !== null,
    version: o.version,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

/**
 * Orders (§5, §6, §16.7, §16.30): created only from a valid quote, with an
 * Idempotency-Key, keeping permanent snapshots of items, addresses and prices.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly quotes: QuoteService,
    private readonly idempotency: IdempotencyService,
    private readonly state: OrderStateService,
    private readonly handover: HandoverService,
  ) {}

  async createFromQuote(customerId: string, quoteId: string, key: string) {
    const scope = `${customerId}:orders.create`;
    const payload = { quoteId };
    const replay = await this.idempotency.replay(scope, key, payload);
    if (replay) return replay;

    const quote = await this.quotes.getOwned(customerId, quoteId);
    const used = await this.prisma.order.findUnique({ where: { quoteId }, select: { id: true } });
    if (used) {
      // A retry with the same key can land just after the first request committed.
      const committed = await this.idempotency.replay(scope, key, payload);
      if (committed) return committed;
      throw conflict('QUOTE_ALREADY_USED', { orderId: used.id });
    }
    // Expired, or the catalogue changed: a new quote the customer must reconfirm (§16.7).
    const expired = quote.expiresAt <= new Date();
    if (expired || !(await this.quotes.catalogueStillValid(quote))) {
      const fresh = await this.quotes.create(customerId, quote.request as never);
      throw conflict(expired ? 'QUOTE_EXPIRED' : 'QUOTE_CHANGED', { quote: this.quotes.present(fresh) });
    }

    const req = quote.request as unknown as { paymentMethod: string; missingItemDefault?: 'SUBSTITUTE' | 'REMOVE' | 'CANCEL' };
    const items = quote.items as unknown as ItemSnapshot[];
    let created: Order | null = null;
    try {
      const r = await this.idempotency.run(scope, key, payload, async (tx) => {
        const n = (await tx.$queryRaw<Array<{ n: bigint }>>`SELECT nextval('order_number_seq') AS "n"`)[0]?.n ?? 0n;
        const store = quote.storeId ? await tx.store.findUnique({ where: { id: quote.storeId }, select: { merchantId: true } }) : null;
        const pharmacyRx = items.length > 0 && quote.type === 'PHARMACY' && (await tx.product.count({ where: { id: { in: items.map((i) => i.productId) }, prescriptionRequired: true } })) > 0;
        const order = await tx.order.create({
          data: {
            number: `YT-${n.toString(ORDER_NUMBER_RADIX).toUpperCase()}`,
            quoteId: quote.id,
            customerId,
            countryCode: quote.countryCode,
            cityId: quote.cityId,
            currency: quote.currency,
            type: quote.type,
            fulfilmentMethod: quote.fulfilmentMethod,
            merchantId: store?.merchantId ?? null,
            storeId: quote.storeId,
            paymentMethod: req.paymentMethod,
            missingItemDefault: req.missingItemDefault ?? 'REMOVE',
            prescriptionStatus: pharmacyRx ? 'PENDING' : 'NOT_REQUIRED',
            pickupSnapshot: quote.pickup ?? Prisma.DbNull,
            dropoffSnapshot: quote.dropoff ?? Prisma.DbNull,
            lines: quote.lines as Prisma.InputJsonValue,
            pricing: quote.pricing as Prisma.InputJsonValue,
            parcel: quote.parcel ?? Prisma.DbNull,
            subtotalMinor: quote.subtotalMinor,
            totalMinor: quote.totalMinor,
            tipMinor: quote.tipMinor,
            pickupZoneId: quote.pickupZoneId,
            dropoffZoneId: quote.dropoffZoneId,
            ageCheckRequired: quote.ageRestricted,
            sizeClass: quote.sizeClass,
            weightGrams: quote.weightGrams,
            equipment: quote.equipment,
            items: {
              create: items.map((i, position) => ({
                position,
                productId: i.productId,
                variantId: i.variantId ?? null,
                variant: (i.variant as unknown as Prisma.InputJsonValue) ?? Prisma.DbNull,
                nameFr: i.name.fr,
                nameEn: i.name.en,
                quantity: i.quantity,
                unitPriceMinor: BigInt(i.unitPrice.amountMinor),
                options: i.options as unknown as Prisma.InputJsonValue,
                lineTotalMinor: BigInt(i.lineTotal.amountMinor),
                ageRestricted: i.ageRestricted,
              })),
            },
          },
        });
        const customer: Actor = { type: 'CUSTOMER', id: customerId };
        await this.state.recordCreation(tx, order, customer);
        await this.handover.create(tx, order);
        // Pay on site (cash at the store) is placed at once; online payments wait for a verified success (§5.2, §7.9).
        let placed = order;
        if (order.paymentMethod === 'CASH') placed = await this.state.transition(order.id, { machine: 'FULFILMENT', to: 'PLACED', actor: { type: 'SYSTEM', id: null }, reason: 'PAY_ON_SITE' }, tx);
        const full = await tx.order.findUniqueOrThrow({ where: { id: placed.id }, include: orderInclude });
        created = full;
        return { status: CREATED, body: presentOrder(full, { contacts: true }) };
      });
      const o = created as Order | null;
      if (o) this.state.announce(o, `FULFILMENT:${o.fulfilmentStatus}`);
      return r;
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('QUOTE_ALREADY_USED');
      throw e;
    }
  }

  async get(id: string): Promise<OrderWithItems> {
    const o = await this.prisma.order.findUnique({ where: { id }, include: orderInclude });
    if (!o) throw notFound('ORDER_NOT_FOUND');
    return o;
  }

  async listForCustomer(customerId: string, q: { cursor?: string; limit?: number }) {
    const take = q.limit ?? PAGE;
    const rows = await this.prisma.order.findMany({
      where: { customerId },
      include: orderInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, take);
    return { items: page.map((o) => presentOrder(o, { contacts: true })), nextCursor: rows.length > take ? (page[page.length - 1]?.id ?? null) : null };
  }

  async listForStore(storeId: string, q: { cursor?: string; limit?: number }) {
    const take = q.limit ?? PAGE;
    const rows = await this.prisma.order.findMany({
      where: { storeId, fulfilmentStatus: { not: 'CREATED' } },
      include: orderInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, take);
    return { items: page.map((o) => presentOrder(o)), nextCursor: rows.length > take ? (page[page.length - 1]?.id ?? null) : null };
  }

  events(orderId: string) {
    return this.prisma.orderEvent.findMany({ where: { orderId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }

  /** Who may read an order: its customer, the store's merchant staff, the assigned rider, staff with orders.VIEW in its city (§2A.2). */
  canView(p: Principal, o: Order): boolean {
    return (
      o.customerId === p.userId ||
      (o.storeId !== null && o.merchantId !== null && canActOnStore(p, o.merchantId, o.storeId, 'ORDERS')) ||
      (o.assignedRiderId !== null && o.assignedRiderId === p.userId) ||
      can(p, 'orders.VIEW', { countryCode: o.countryCode, cityId: o.cityId })
    );
  }

  /** Checks the caller really holds the capacity they act in, for this order. */
  actorFor(p: Principal, o: Order, as: Exclude<ActorType, 'SYSTEM'>): Actor {
    const ok = (() => {
      switch (as) {
        case 'CUSTOMER':
          return o.customerId === p.userId;
        case 'MERCHANT':
          return o.storeId !== null && o.merchantId !== null && canActOnStore(p, o.merchantId, o.storeId, 'ORDERS');
        case 'PHARMACIST':
          return o.storeId !== null && (hasMembership(p, 'PHARMACIST', 'STORE', o.storeId) || (o.merchantId !== null && hasMembership(p, 'PHARMACIST', 'MERCHANT', o.merchantId)));
        case 'RIDER':
          // The assigned rider, or a rider answering an offer (the accept itself checks the offer is theirs, §9).
          return hasMembership(p, 'RIDER') && (o.assignedRiderId === p.userId || o.assignmentStatus === 'OFFERED');
        case 'SUPPORT':
          return can(p, 'orders.EDIT', { countryCode: o.countryCode, cityId: o.cityId });
      }
    })();
    if (!ok) throw forbidden('ACTOR_NOT_ALLOWED');
    return { type: as, id: p.userId };
  }

  revealHandoverCode(orderId: string) {
    return this.handover.reveal(orderId);
  }

  /**
   * Handover with the customer's code (§10.3), at the door (rider) or the
   * counter (merchant). A right code is recorded first; the order then
   * finishes if every other prerequisite holds, else `pending` names the guard
   * still missing (payment, ID check) and the actor completes it afterwards.
   */
  async completeHandover(o: OrderWithItems, code: string, actor: Actor) {
    const r = await this.handover.verify(o, code, { type: actor.type, id: actor.id as string });
    if (!r.ok) {
      // Too many wrong codes: support takes over (§10.3, §16.27).
      if (r.code === 'HANDOVER_CODE_LOCKED') this.state.announce(o, 'HANDOVER:LOCKED');
      throw conflict(r.code, r.attemptsLeft !== undefined ? { attemptsLeft: r.attemptsLeft } : undefined);
    }
    const to = o.fulfilmentMethod === 'DELIVERY' ? 'DELIVERED' : 'COLLECTED';
    let pending: string | null = null;
    try {
      await this.state.transition(o.id, { machine: 'FULFILMENT', to, actor, reason: null });
    } catch (e) {
      const body = e instanceof AppError ? (e.getResponse() as { code?: string; guard?: string }) : null;
      if (body?.code !== 'TRANSITION_PREREQUISITE') throw e;
      pending = body.guard ?? null;
      const now = await this.get(o.id);
      this.state.announce(now, 'HANDOVER_VERIFIED');
    }
    return { verified: true as const, pending, order: presentOrder(await this.get(o.id)) };
  }

  transitionAs(orderId: string, req: Parameters<OrderStateService['transition']>[1]) {
    return this.state.transition(orderId, req);
  }

  /**
   * ID check at handover (§16.48): PASSED lets the handover complete; REFUSED
   * ends the delivery (FAILED → return flow) or cancels the pickup.
   */
  async ageCheck(p: Principal, orderId: string, result: 'PASSED' | 'REFUSED', as: 'MERCHANT' | 'RIDER') {
    const o = await this.get(orderId);
    const actor = this.actorFor(p, o, as);
    if (!o.ageCheckRequired) throw badRequest('AGE_CHECK_NOT_REQUIRED');
    if (as === 'RIDER' && (o.fulfilmentStatus !== 'PICKED_UP' || o.assignedRiderId !== p.userId)) throw conflict('TRANSITION_NOT_ALLOWED');
    if (as === 'MERCHANT' && (o.fulfilmentStatus !== 'READY_FOR_PICKUP' || o.fulfilmentMethod === 'DELIVERY')) throw conflict('TRANSITION_NOT_ALLOWED');
    if (result === 'PASSED') {
      await this.prisma.$transaction(async (tx) => {
        await tx.order.update({ where: { id: o.id }, data: { ageCheckedAt: new Date(), ageCheckedBy: p.userId, version: { increment: 1 } } });
        // No ID photo is stored, only that the check was done (§16.48).
        await tx.orderEvent.create({ data: { orderId: o.id, machine: 'FULFILMENT', actorType: actor.type, actorId: actor.id, fromState: o.fulfilmentStatus, toState: o.fulfilmentStatus, reason: 'AGE_CHECK_PASSED' } });
      });
      return this.get(o.id);
    }
    const to = as === 'RIDER' ? 'FAILED' : 'CANCELLED';
    await this.state.transition(o.id, { machine: 'FULFILMENT', to, actor, reason: 'AGE_CHECK_REFUSED' });
    return this.get(o.id);
  }
}
