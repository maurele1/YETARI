import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { z } from 'zod';
import { StockService } from '../catalogue/stock.service';
import { canOrder, effectivePrice, type OptionType } from '../catalogue/variants';
import { badRequest, conflict, notFound } from '../common/errors';
import type { MissingItemInput } from '../contracts/schemas';
import type { ChangeRequest, Order, OrderItem, Prisma } from '../generated/prisma/client';
import type { MissingItemAction } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import { OrderStateService, type Actor } from './state/order-state.service';

type Tx = Prisma.TransactionClient;
const SWEEP_EVERY_MS = 30_000; // not-a-rule: how often expired requests are checked
const MISSING_ALLOWED_FROM = ['PLACED', 'MERCHANT_ACCEPTED', 'PREPARING'];

interface SubstituteSnapshot {
  productId: string;
  variantId: string;
  name: { fr: string; en: string };
  variant: { sku: string; options: Array<{ type: { fr: string; en: string }; value: string }> } | null;
  quantity: number;
  unitPriceMinor: string;
  lineTotalMinor: string;
  ageRestricted: boolean;
}

const money = (amountMinor: bigint | string, currency: string) => ({ amountMinor: amountMinor.toString(), currency });

export function presentChangeRequest(c: ChangeRequest, currency: string) {
  const s = c.substitute as SubstituteSnapshot | null;
  return {
    id: c.id,
    orderItemId: c.orderItemId,
    status: c.status,
    substitute: s
      ? { productId: s.productId, variantId: s.variantId, name: s.name, variant: s.variant, quantity: s.quantity, unitPrice: money(s.unitPriceMinor, currency), lineTotal: money(s.lineTotalMinor, currency) }
      : null,
    note: c.note,
    defaultAction: c.defaultAction,
    expiresAt: c.expiresAt.toISOString(),
    outcome: c.outcome,
    decidedBy: c.decidedByType,
    amountDelta: money(c.amountDeltaMinor, currency),
    createdAt: c.createdAt.toISOString(),
  };
}

/**
 * Missing item during preparation (§16.15, §2A.5): the merchant marks a line
 * unavailable and may propose a substitute; the customer accepts it, removes
 * the item or cancels. Without an answer before the deadline, the choice made
 * at checkout applies. Nothing changes the price without this path.
 */
@Injectable()
export class ChangeRequestsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(ChangeRequestsService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
    private readonly stock: StockService,
    private readonly state: OrderStateService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.expireDue().catch((e) => this.log.warn(String(e))), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async lockOrder(tx: Tx, orderId: string): Promise<Order> {
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`;
    const o = await tx.order.findUnique({ where: { id: orderId } });
    if (!o) throw notFound('ORDER_NOT_FOUND');
    return o;
  }

  /** The merchant marks an item missing, optionally with a substitute from the same store. */
  async markMissing(order: Order, input: z.infer<typeof MissingItemInput>, actor: Actor) {
    const r = await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, order.id);
      if (!MISSING_ALLOWED_FROM.includes(o.fulfilmentStatus)) throw conflict('TRANSITION_NOT_ALLOWED', { from: o.fulfilmentStatus });
      const item = await tx.orderItem.findUnique({ where: { id: input.orderItemId } });
      if (!item || item.orderId !== o.id || item.status !== 'ACTIVE') throw badRequest('ORDER_ITEM_NOT_FOUND');
      const substitute = input.substitute ? await this.substituteSnapshot(tx, o, input.substitute.variantId, input.substitute.quantity) : null;
      const timeout = (await this.rules.get('orders.missingItemResponseTimeout', o.pickupZoneId ? { zoneId: o.pickupZoneId } : { cityId: o.cityId })).value as number;
      const defaultAction: MissingItemAction = o.missingItemDefault === 'SUBSTITUTE' && !substitute ? 'REMOVE' : o.missingItemDefault;
      let cr: ChangeRequest;
      try {
        cr = await tx.changeRequest.create({
          data: {
            orderId: o.id,
            orderItemId: item.id,
            substituteVariantId: substitute?.variantId ?? null,
            substituteQuantity: substitute?.quantity ?? null,
            substitute: (substitute as unknown as Prisma.InputJsonValue) ?? undefined,
            note: input.note ?? null,
            defaultAction,
            expiresAt: new Date(Date.now() + timeout * 1000), // not-a-rule: seconds to ms
            createdBy: actor.id as string,
          },
        });
      } catch (e) {
        if ((e as { code?: string }).code === 'P2002') throw conflict('CHANGE_REQUEST_PENDING');
        throw e;
      }
      await tx.order.update({ where: { id: o.id }, data: { pendingCustomerConfirmation: true, version: { increment: 1 } } });
      await tx.orderEvent.create({ data: { orderId: o.id, machine: 'FULFILMENT', actorType: actor.type, actorId: actor.id, fromState: o.fulfilmentStatus, toState: o.fulfilmentStatus, reason: substitute ? 'ITEM_MISSING_SUBSTITUTE_PROPOSED' : 'ITEM_MISSING' } });
      return presentChangeRequest(cr, o.currency);
    });
    await this.announce(order.id, 'CHANGE_REQUEST');
    return r;
  }

  private async announce(orderId: string, change: string) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (o) this.state.announce(o, change);
  }

  private async substituteSnapshot(tx: Tx, o: Order, variantId: string, quantity: number): Promise<SubstituteSnapshot> {
    const v = await tx.variant.findUnique({ where: { id: variantId }, include: { product: true } });
    const p = v?.product;
    if (!v || !p || v.storeId !== o.storeId || p.status !== 'ACTIVE' || p.unpublishedAt !== null || !['NOT_REQUIRED', 'APPROVED'].includes(p.moderationStatus) || p.prescriptionRequired) {
      throw badRequest('SUBSTITUTE_INVALID');
    }
    if (!canOrder(v, quantity)) throw conflict('SUBSTITUTE_UNAVAILABLE');
    if (p.ageRestricted && !o.ageCheckRequired) throw badRequest('SUBSTITUTE_INVALID', { reason: 'AGE_RESTRICTED' });
    const unit = effectivePrice(v, new Date());
    const types = p.optionTypes as unknown as OptionType[];
    return {
      productId: p.id,
      variantId: v.id,
      name: { fr: p.nameFr, en: p.nameEn },
      variant: { sku: v.sku, options: types.map((t) => ({ type: { fr: t.nameFr, en: t.nameEn }, value: (v.options as Record<string, string>)[t.key] ?? '' })) },
      quantity,
      unitPriceMinor: unit.toString(),
      lineTotalMinor: (unit * BigInt(quantity)).toString(),
      ageRestricted: p.ageRestricted,
    };
  }

  /** The customer's answer. */
  async answer(order: Order, id: string, choice: MissingItemAction, customerId: string) {
    const r = await this.prisma.$transaction(async (tx) => {
      await this.lockOrder(tx, order.id);
      const cr = await tx.changeRequest.findUnique({ where: { id } });
      if (!cr || cr.orderId !== order.id) throw notFound('CHANGE_REQUEST_NOT_FOUND');
      if (cr.status !== 'PENDING') throw conflict('ALREADY_DECIDED');
      if (cr.expiresAt <= new Date()) throw conflict('CHANGE_REQUEST_EXPIRED');
      if (choice === 'SUBSTITUTE' && !cr.substitute) throw badRequest('SUBSTITUTE_INVALID');
      return this.resolve(tx, cr, choice, { type: 'CUSTOMER', id: customerId });
    });
    await this.announce(order.id, 'CHANGE_RESOLVED');
    return r;
  }

  /** Applies the default action to every request past its deadline. */
  async expireDue(now: Date = new Date()): Promise<number> {
    const due = await this.prisma.changeRequest.findMany({ where: { status: 'PENDING', expiresAt: { lte: now } }, select: { id: true, orderId: true } });
    let n = 0;
    for (const d of due) {
      await this.prisma
        .$transaction(async (tx) => {
          await this.lockOrder(tx, d.orderId);
          const cr = await tx.changeRequest.findUnique({ where: { id: d.id } });
          if (!cr || cr.status !== 'PENDING') return;
          await this.resolve(tx, cr, cr.defaultAction, { type: 'SYSTEM', id: null });
          n++;
        })
        .then(() => this.announce(d.orderId, 'CHANGE_RESOLVED'))
        .catch((e) => this.log.warn(`change request ${d.id}: ${String(e)}`));
    }
    return n;
  }

  /**
   * Applies an outcome in the order's transaction. A substitute that cannot be
   * reserved any more falls back to removal when the system decides, and is
   * refused when the customer chose it (they can then remove or cancel).
   */
  private async resolve(tx: Tx, cr: ChangeRequest, choice: MissingItemAction, by: Actor) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: cr.orderId } });
    const item = await tx.orderItem.findUniqueOrThrow({ where: { id: cr.orderItemId } });
    let outcome = choice;
    let delta = 0n;
    if (outcome === 'SUBSTITUTE') {
      const sub = cr.substitute as unknown as SubstituteSnapshot;
      const ok = await this.reserveSubstitute(tx, order, sub);
      if (!ok) {
        if (by.type !== 'SYSTEM') throw conflict('SUBSTITUTE_UNAVAILABLE');
        outcome = 'REMOVE';
      } else {
        await this.closeMissing(tx, order, item, 'ITEM_SUBSTITUTED');
        await tx.orderItem.update({ where: { id: item.id }, data: { status: 'SUBSTITUTED' } });
        const last = await tx.orderItem.aggregate({ where: { orderId: order.id }, _max: { position: true } });
        await tx.orderItem.create({
          data: {
            orderId: order.id,
            position: (last._max.position ?? 0) + 1,
            productId: sub.productId,
            variantId: sub.variantId,
            variant: sub.variant as unknown as Prisma.InputJsonValue,
            nameFr: sub.name.fr,
            nameEn: sub.name.en,
            quantity: sub.quantity,
            unitPriceMinor: BigInt(sub.unitPriceMinor),
            options: [],
            lineTotalMinor: BigInt(sub.lineTotalMinor),
            ageRestricted: sub.ageRestricted,
            replacesItemId: item.id,
          },
        });
        delta = BigInt(sub.lineTotalMinor) - item.lineTotalMinor;
      }
    }
    if (outcome === 'REMOVE') {
      await this.closeMissing(tx, order, item, 'ITEM_REMOVED');
      await tx.orderItem.update({ where: { id: item.id }, data: { status: 'REMOVED' } });
      delta = -item.lineTotalMinor;
    }
    await tx.changeRequest.update({ where: { id: cr.id }, data: { status: 'RESOLVED', outcome, decidedByType: by.type, decidedById: by.id, decidedAt: new Date(), amountDeltaMinor: delta } });
    const stillPending = (await tx.changeRequest.count({ where: { orderId: order.id, status: 'PENDING' } })) > 0;
    await tx.order.update({
      where: { id: order.id },
      data: {
        pendingCustomerConfirmation: stillPending,
        // The approved subtotal and total stay as quoted (§2A.4); the change is an explicit adjustment.
        adjustmentsMinor: { increment: delta },
        version: { increment: 1 },
      },
    });
    await tx.orderEvent.create({ data: { orderId: order.id, machine: 'FULFILMENT', actorType: by.type, actorId: by.id, fromState: order.fulfilmentStatus, toState: order.fulfilmentStatus, reason: `CHANGE_${outcome}` } });
    const remaining = await tx.orderItem.count({ where: { orderId: order.id, status: 'ACTIVE' } });
    if (outcome === 'CANCEL' || remaining === 0) {
      await this.state.transition(order.id, { machine: 'FULFILMENT', to: 'CANCELLED', actor: { type: 'SYSTEM', id: null }, reason: outcome === 'CANCEL' ? 'CUSTOMER_DECLINED_CHANGE' : 'ALL_ITEMS_MISSING' }, tx);
    }
    const final = await tx.changeRequest.findUniqueOrThrow({ where: { id: cr.id } });
    return presentChangeRequest(final, order.currency);
  }

  private async reserveSubstitute(tx: Tx, order: Order, sub: SubstituteSnapshot): Promise<boolean> {
    const v = await tx.variant.findUnique({ where: { id: sub.variantId } });
    if (!v || !canOrder(v, sub.quantity)) return false;
    if (!v.trackInventory) return true;
    try {
      await this.stock.apply(tx, { variantId: v.id, kind: 'RESERVED', units: sub.quantity, orderId: order.id, reason: 'SUBSTITUTE' });
      return true;
    } catch (e) {
      if ((e as { code?: string }).code === 'OUT_OF_STOCK') return false;
      throw e;
    }
  }

  /**
   * The missing units were never really there: the reservation is closed and
   * the count corrected in one step (released, then adjusted down with a reason),
   * so available stock stays what it was.
   */
  private async closeMissing(tx: Tx, order: Order, item: OrderItem, reason: string) {
    if (!item.variantId) return;
    const out = await this.stock.outstanding(tx, order.id, item.variantId);
    const reserved = Math.min(out.get(item.variantId) ?? 0, item.quantity);
    if (reserved <= 0) return;
    await this.stock.releaseForOrder(tx, order.id, reason, item.variantId, reserved);
    const tracked = await tx.variant.findUnique({ where: { id: item.variantId }, select: { trackInventory: true } });
    if (!tracked?.trackInventory) return;
    await this.stock.apply(tx, { variantId: item.variantId, kind: 'ADJUSTED', units: reserved, delta: -reserved, orderId: order.id, reason: `missing during preparation (${order.number})` });
  }
}
