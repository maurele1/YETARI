import { Inject, Injectable } from '@nestjs/common';
import { can, canActOnStore, type Principal } from '../auth/principal';
import { CALL_PROVIDER, type CallProvider } from '../calls/call-provider';
import { conflict, forbidden, notFound } from '../common/errors';
import type { Order } from '../generated/prisma/client';
import { TERMINAL_FULFILMENT } from '../orders/state/transitions';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';

export const CALL_TARGETS = ['PICKUP', 'DROPOFF', 'CUSTOMER', 'RIDER'] as const;
export type CallTarget = (typeof CALL_TARGETS)[number];
export const CALLER_ROLES = ['CUSTOMER', 'MERCHANT', 'RIDER', 'SUPPORT'] as const;
export type CallerRole = (typeof CALLER_ROLES)[number];
const MS_PER_SECOND = 1000; // not-a-rule: unit conversion

/** Who may call whom about an order (§16.6). Support staff need phoneNumbers.VIEW. */
const ALLOWED: Record<CallerRole, readonly CallTarget[]> = {
  CUSTOMER: ['PICKUP', 'RIDER'],
  MERCHANT: ['DROPOFF', 'CUSTOMER', 'RIDER'],
  RIDER: ['PICKUP', 'DROPOFF'],
  SUPPORT: CALL_TARGETS,
};

/**
 * Phone numbers and exact locations of the people of an order (§16.6, §16.23).
 * Riders and merchants get a number only while the order is active, plus the
 * grace period from the Rules center (`privacy.phoneVisibilityGrace`); the
 * same window applies to a rider seeing exact pins. Numbers never appear in
 * order payloads for them: they come one at a time from `call`, through the
 * CallProvider (masking when available), and each hand-out is logged.
 */
@Injectable()
export class ContactService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
    @Inject(CALL_PROVIDER) private readonly calls: CallProvider,
  ) {}

  /** Active, or finished less than the grace period ago. */
  async windowOpen(o: Pick<Order, 'id' | 'fulfilmentStatus' | 'countryCode'>, now = new Date()): Promise<boolean> {
    if (!TERMINAL_FULFILMENT.includes(o.fulfilmentStatus)) return true;
    const ended = await this.prisma.orderEvent.findFirst({ where: { orderId: o.id, machine: 'FULFILMENT', toState: { in: [...TERMINAL_FULFILMENT] } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    if (!ended) return false;
    const grace = (await this.rules.get('privacy.phoneVisibilityGrace', { countryCode: o.countryCode })).value as number;
    return now.getTime() < ended.createdAt.getTime() + grace * MS_PER_SECOND;
  }

  private holds(p: Principal, o: Order, as: CallerRole): boolean {
    switch (as) {
      case 'CUSTOMER':
        return o.customerId === p.userId;
      case 'MERCHANT':
        return o.storeId !== null && o.merchantId !== null && canActOnStore(p, o.merchantId, o.storeId, 'ORDERS');
      case 'RIDER':
        return o.assignedRiderId === p.userId;
      case 'SUPPORT':
        return can(p, 'phoneNumbers.VIEW', { countryCode: o.countryCode, cityId: o.cityId });
    }
  }

  private async numberOf(o: Order, to: CallTarget): Promise<string | null> {
    const snap = (j: unknown) => (j as { contactPhone?: string } | null)?.contactPhone ?? null;
    switch (to) {
      case 'PICKUP':
        if (o.storeId) return (await this.prisma.store.findUnique({ where: { id: o.storeId }, select: { phoneE164: true } }))?.phoneE164 ?? null;
        return snap(o.pickupSnapshot);
      case 'DROPOFF':
        return o.fulfilmentMethod === 'DELIVERY' ? snap(o.dropoffSnapshot) : null;
      case 'CUSTOMER':
        return (await this.prisma.user.findUnique({ where: { id: o.customerId }, select: { phoneE164: true } }))?.phoneE164 ?? null;
      case 'RIDER':
        return o.assignedRiderId ? ((await this.prisma.user.findUnique({ where: { id: o.assignedRiderId }, select: { phoneE164: true } }))?.phoneE164 ?? null) : null;
    }
  }

  /** A number to dial about this order, if the caller may have it now; logged (§16.6). */
  async call(p: Principal, orderId: string, to: CallTarget, as: CallerRole) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o) throw notFound('ORDER_NOT_FOUND');
    if (!this.holds(p, o, as)) throw forbidden('ACTOR_NOT_ALLOWED');
    if (!ALLOWED[as].includes(to)) throw forbidden('CALL_NOT_ALLOWED');
    if (as !== 'SUPPORT' && !(await this.windowOpen(o))) throw forbidden('CONTACT_NO_LONGER_AVAILABLE');
    const number = await this.numberOf(o, to);
    if (!number) throw conflict('CONTACT_NOT_AVAILABLE');
    const r = await this.calls.connect({ orderId: o.id, callerId: p.userId, targetE164: number });
    await this.prisma.contactAccessLog.create({ data: { orderId: o.id, viewerId: p.userId, viewerAs: as, kind: 'PHONE', target: to, method: r.method } });
    return { method: r.method, dial: r.dial, expiresAt: r.expiresAt?.toISOString() ?? null };
  }

  /** Records that someone saw an exact location of an order (once per person, order and target). */
  async logLocationView(orderId: string, viewerId: string, viewerAs: CallerRole, target: 'PICKUP' | 'DROPOFF' | 'CUSTOMER_LIVE' | 'RIDER') {
    const seen = await this.prisma.contactAccessLog.findFirst({ where: { orderId, viewerId, kind: 'LOCATION', target }, select: { id: true } });
    if (!seen) await this.prisma.contactAccessLog.create({ data: { orderId, viewerId, viewerAs, kind: 'LOCATION', target, method: 'VIEW' } });
  }
}
