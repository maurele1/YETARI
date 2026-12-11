import { Injectable } from '@nestjs/common';
import { conflict } from '../common/errors';
import type { Order, Prisma, Refund } from '../generated/prisma/client';

type Tx = Prisma.TransactionClient;

/** What the customer paid online for an order (0 when nothing was captured). */
export function capturedMinor(o: Pick<Order, 'paymentStatus' | 'totalMinor' | 'adjustmentsMinor'>): bigint {
  const paid = o.paymentStatus === 'SUCCEEDED' || o.paymentStatus === 'REFUND_PENDING' || o.paymentStatus === 'PARTIALLY_REFUNDED' || o.paymentStatus === 'REFUNDED';
  return paid ? o.totalMinor + o.adjustmentsMinor : 0n;
}

/**
 * Refunds (§7.5): each one its own record and status, several partial refunds
 * allowed, never more in total than what was captured. Creating one is part of
 * the cancellation transaction; the result comes back from the payment
 * provider (Phase 2; simulated in development).
 */
@Injectable()
export class RefundsService {
  async request(
    tx: Tx,
    o: Order,
    input: { amountMinor: bigint; reason: string; idempotencyKey: string; requestedBy: string | null; approvedByPolicy: boolean; approvedBy?: string | null },
  ): Promise<Refund> {
    const same = await tx.refund.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (same) return same;
    if (input.amountMinor <= 0n) throw conflict('REFUND_AMOUNT_INVALID');
    const taken = await tx.refund.aggregate({ where: { orderId: o.id, status: { not: 'FAILED' } }, _sum: { amountMinor: true } });
    if ((taken._sum.amountMinor ?? 0n) + input.amountMinor > capturedMinor(o)) throw conflict('REFUND_EXCEEDS_CAPTURED');
    const approved = input.approvedByPolicy || Boolean(input.approvedBy);
    return tx.refund.create({
      data: {
        orderId: o.id,
        amountMinor: input.amountMinor,
        currency: o.currency,
        reason: input.reason,
        requestedBy: input.requestedBy,
        approvedBy: input.approvedBy ?? null,
        approvedByPolicy: input.approvedByPolicy,
        status: approved ? 'APPROVED' : 'REQUESTED',
        idempotencyKey: input.idempotencyKey,
      },
    });
  }
}
