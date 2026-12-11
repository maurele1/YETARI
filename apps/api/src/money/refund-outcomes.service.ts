import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../common/errors';
import type { Refund } from '../generated/prisma/client';
import { OrderStateService } from '../orders/state/order-state.service';
import { PrismaService } from '../prisma/prisma.service';
import { Account, LedgerService } from './ledger.service';

/**
 * The provider's answer to a refund. Success posts the ledger journal and,
 * once no refund is still in progress, derives the order's payment status
 * (REFUNDED or PARTIALLY_REFUNDED, §7.5). Failure opens a finance issue.
 */
@Injectable()
export class RefundOutcomesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly state: OrderStateService,
  ) {}

  async complete(refundId: string, outcome: { succeeded: true; providerReference: string } | { succeeded: false; failureReason: string }): Promise<Refund> {
    const r0 = await this.prisma.refund.findUnique({ where: { id: refundId } });
    if (!r0) throw notFound('REFUND_NOT_FOUND');
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${r0.orderId}::uuid FOR UPDATE`;
      const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
      if (r.status === 'SUCCEEDED' || r.status === 'FAILED') return { refund: r, order: null };
      if (r.status === 'REQUESTED') throw conflict('REFUND_NOT_APPROVED');
      const o = await tx.order.findUniqueOrThrow({ where: { id: r.orderId } });
      if (!outcome.succeeded) {
        return { refund: await tx.refund.update({ where: { id: r.id }, data: { status: 'FAILED', failureReason: outcome.failureReason } }), order: o };
      }
      const done = await tx.refund.update({ where: { id: r.id }, data: { status: 'SUCCEEDED', providerReference: outcome.providerReference } });
      await this.ledger.post(tx, {
        purpose: 'REFUND',
        sourceType: 'Refund',
        sourceEventId: r.id,
        countryCode: o.countryCode,
        currency: r.currency,
        orderId: o.id,
        lines: [
          { accountId: Account.customerRefunds(), amountMinor: r.amountMinor },
          { accountId: Account.providerClearing(o.paymentMethod), amountMinor: -r.amountMinor },
        ],
      });
      let order = o;
      const open = await tx.refund.count({ where: { orderId: o.id, status: { in: ['REQUESTED', 'APPROVED', 'SUBMITTED'] } } });
      if (open === 0 && o.paymentStatus === 'REFUND_PENDING') {
        const refunded = await tx.refund.aggregate({ where: { orderId: o.id, status: 'SUCCEEDED' }, _sum: { amountMinor: true } });
        const all = (refunded._sum.amountMinor ?? 0n) >= o.totalMinor + o.adjustmentsMinor;
        order = await this.state.transition(o.id, { machine: 'PAYMENT', to: all ? 'REFUNDED' : 'PARTIALLY_REFUNDED', actor: { type: 'SYSTEM', id: null }, reason: 'REFUND_SUCCEEDED' }, tx);
      }
      return { refund: done, order };
    });
    if (result.order) {
      if (result.refund.status === 'FAILED') this.state.announce(result.order, 'REFUND:FAILED');
      else this.state.announce(result.order, 'REFUND:SUCCEEDED');
    }
    return result.refund;
  }
}
