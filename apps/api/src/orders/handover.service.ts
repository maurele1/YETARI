import { Injectable } from '@nestjs/common';
import { CryptoService } from '../auth/crypto';
import { badRequest, conflict, notFound } from '../common/errors';
import type { Order, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';

type Tx = Prisma.TransactionClient;
const HMAC_PURPOSE = 'handover-code';
const MS_PER_SECOND = 1000; // not-a-rule: unit conversion

export type HandoverResult = { ok: true } | { ok: false; code: 'HANDOVER_CODE_WRONG' | 'HANDOVER_CODE_LOCKED' | 'HANDOVER_CODE_EXPIRED' | 'HANDOVER_CODE_USED'; attemptsLeft?: number };

/**
 * Delivery and pickup codes (§10.3). Generated on the server with the CSPRNG
 * when the order is created; kept as an HMAC (to check) and encrypted (to show
 * to the customer only). Limited attempts, expiry, single use. Rider and
 * merchant APIs never return the code; they only submit what they were told.
 */
@Injectable()
export class HandoverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly rules: RulesService,
  ) {}

  async create(tx: Tx, order: Pick<Order, 'id' | 'countryCode' | 'fulfilmentMethod'>): Promise<void> {
    const scope = { countryCode: order.countryCode };
    const digits = (await this.rules.get('security.handoverCode.digits', scope)).value as number;
    const validity = (await this.rules.get('security.handoverCode.validity', scope)).value as number;
    const code = this.crypto.otpCode(digits);
    await tx.handoverCode.create({
      data: {
        orderId: order.id,
        kind: order.fulfilmentMethod === 'DELIVERY' ? 'DELIVERY' : 'PICKUP',
        codeHmac: this.crypto.hmac(`${HMAC_PURPOSE}:${order.id}`, code),
        codeEnc: this.crypto.encrypt(code),
        expiresAt: new Date(Date.now() + validity * MS_PER_SECOND),
      },
    });
  }

  /** For the customer (or the parcel recipient by SMS) only. */
  async reveal(orderId: string): Promise<{ code: string; kind: 'DELIVERY' | 'PICKUP'; expiresAt: string; used: boolean }> {
    const h = await this.prisma.handoverCode.findUnique({ where: { orderId } });
    if (!h) throw notFound('HANDOVER_CODE_NOT_FOUND');
    return { code: this.crypto.decrypt(h.codeEnc), kind: h.kind, expiresAt: h.expiresAt.toISOString(), used: h.usedAt !== null };
  }

  /**
   * Support unlocks a locked or expired code after checking who is at the door
   * (§16.27): a fresh code replaces the old one, attempts start again, and only
   * the customer can see it. Refused once the code was used.
   */
  async reissue(order: Pick<Order, 'id' | 'countryCode'>): Promise<void> {
    const scope = { countryCode: order.countryCode };
    const [digits, validity] = await Promise.all([this.rules.get('security.handoverCode.digits', scope), this.rules.get('security.handoverCode.validity', scope)]);
    const code = this.crypto.otpCode(digits.value as number);
    const n = await this.prisma.handoverCode.updateMany({
      where: { orderId: order.id, usedAt: null },
      data: {
        codeHmac: this.crypto.hmac(`${HMAC_PURPOSE}:${order.id}`, code),
        codeEnc: this.crypto.encrypt(code),
        attempts: 0,
        expiresAt: new Date(Date.now() + (validity.value as number) * MS_PER_SECOND),
      },
    });
    if (n.count === 0) throw conflict('HANDOVER_CODE_USED');
  }

  /**
   * Checks a code given at the door or the counter. A wrong code counts an
   * attempt (kept even though the handover fails); after the limit the code is
   * locked and only support can confirm the handover. Success marks the code
   * used and the order handover as verified, in one transaction.
   */
  async verify(order: Pick<Order, 'id' | 'countryCode' | 'fulfilmentStatus'>, given: string, actor: { type: string; id: string }): Promise<HandoverResult> {
    const max = (await this.rules.get('security.handoverCode.maxAttempts', { countryCode: order.countryCode })).value as number;
    const value = given.trim();
    if (!/^\d{4,8}$/.test(value)) throw badRequest('VALIDATION'); // not-a-rule: accepted code format (any configured length)
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "orderId" FROM "HandoverCode" WHERE "orderId" = ${order.id}::uuid FOR UPDATE`;
      const h = await tx.handoverCode.findUnique({ where: { orderId: order.id } });
      if (!h) throw conflict('HANDOVER_CODE_NOT_FOUND');
      if (h.usedAt) return { ok: false, code: 'HANDOVER_CODE_USED' } as const;
      if (h.attempts >= max) return { ok: false, code: 'HANDOVER_CODE_LOCKED' } as const;
      if (h.expiresAt <= new Date()) return { ok: false, code: 'HANDOVER_CODE_EXPIRED' } as const;
      if (!this.crypto.equalHmac(`${HMAC_PURPOSE}:${order.id}`, value, h.codeHmac)) {
        const n = await tx.handoverCode.update({ where: { orderId: order.id }, data: { attempts: { increment: 1 } } });
        return n.attempts >= max ? ({ ok: false, code: 'HANDOVER_CODE_LOCKED' } as const) : ({ ok: false, code: 'HANDOVER_CODE_WRONG', attemptsLeft: max - n.attempts } as const);
      }
      const now = new Date();
      await tx.handoverCode.update({ where: { orderId: order.id }, data: { usedAt: now } });
      await tx.order.update({ where: { id: order.id }, data: { handoverVerifiedAt: now, version: { increment: 1 } } });
      await tx.orderEvent.create({ data: { orderId: order.id, machine: 'FULFILMENT', actorType: actor.type, actorId: actor.id, fromState: order.fulfilmentStatus, toState: order.fulfilmentStatus, reason: 'HANDOVER_CODE_VERIFIED' } });
      return { ok: true } as const;
    });
  }
}
