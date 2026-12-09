import { Injectable } from '@nestjs/common';
import type { Order, OrderCancellation, Prisma } from '../../generated/prisma/client';
import type { Fault } from '../../generated/prisma/enums';
import { Account, LedgerService, type JournalLine } from '../../money/ledger.service';
import { capturedMinor, RefundsService } from '../../money/refunds.service';
import { PricingService } from '../../pricing/pricing.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RulesService } from '../../rules/rules.service';
import type { ActorType } from '../state/transitions';
import { decide, type CancellationFees, type Decision, type PolicyOrder } from './policy';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

const DELIVERY_LINES: readonly string[] = ['DELIVERY_FEE', 'SIZE_SUPPLEMENT', 'SURCHARGE_RAIN', 'SURCHARGE_NIGHT', 'SURCHARGE_PEAK', 'SURCHARGE_CAP'];
const MS_PER_SECOND = 1000; // not-a-rule: unit conversion

export interface SettlementRequest {
  kind: 'CANCELLED' | 'FAILED';
  actor: { type: ActorType; id: string | null };
  reasonCode?: string | null;
  reason?: string | null;
  fault?: Fault | null;
  waiveFee?: boolean;
}

type Allowed = Extract<Decision, { allowed: true }>;

/**
 * Applies the cancellation policy (§16.26) to an order: previews it for the
 * person about to cancel, refuses what the stage does not allow, and when the
 * order is cancelled or fails records the settlement, the refund (§7.5) and a
 * balanced ledger journal (§8.1), all in the status change's transaction.
 */
@Injectable()
export class CancellationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
    private readonly rules: RulesService,
    private readonly ledger: LedgerService,
    private readonly refunds: RefundsService,
  ) {}

  async fees(o: Order, db: Db = this.prisma): Promise<CancellationFees> {
    const merchant = o.merchantId ? await db.merchant.findUnique({ where: { id: o.merchantId }, select: { type: true } }) : null;
    const r = await this.pricing.resolve('cancellation.fees', {
      countryCode: o.countryCode,
      cityId: o.cityId,
      zoneId: o.pickupZoneId,
      merchantType: merchant?.type ?? null,
      merchantId: o.merchantId,
      storeId: o.storeId,
      service: o.type,
    });
    const v = (r.value ?? {}) as Record<string, unknown>;
    const n = (k: string) => Number(v[k] ?? 0);
    const m = (k: string) => BigInt((v[k] as string | undefined) ?? '0');
    return {
      preparingItemsBps: n('preparingItemsBps'),
      readyItemsBps: n('readyItemsBps'),
      deliveryFeeBps: n('deliveryFeeBps'),
      pickupNoShowBps: n('pickupNoShowBps'),
      parcelArrivedFeeMinor: m('parcelArrivedFeeMinor'),
      failedReturnFeeMinor: m('failedReturnFeeMinor'),
      merchantShareBps: n('merchantShareBps'),
      riderCompensationMinor: m('riderCompensationMinor'),
    };
  }

  policyOrder(o: Order): PolicyOrder {
    const lines = (o.lines as Array<{ kind: string; amount: { amountMinor: string } }>) ?? [];
    const deliveryMinor = lines.filter((l) => DELIVERY_LINES.includes(l.kind)).reduce((s, l) => s + BigInt(l.amount.amountMinor), 0n);
    return {
      type: o.type,
      fulfilmentMethod: o.fulfilmentMethod,
      fulfilmentStatus: o.fulfilmentStatus,
      riderAssigned: o.assignmentStatus === 'ASSIGNED' && o.assignedRiderId !== null,
      arrivedAtPickup: o.arrivedAtPickupAt !== null,
      paidMinor: capturedMinor(o),
      itemsMinor: o.subtotalMinor + o.adjustmentsMinor,
      deliveryMinor,
    };
  }

  private async withinFreeWindow(o: Order, db: Db, at: Date): Promise<boolean> {
    const accepted = await db.orderEvent.findFirst({ where: { orderId: o.id, machine: 'FULFILMENT', toState: 'MERCHANT_ACCEPTED' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    if (!accepted) return true;
    const window = (await this.rules.get('cancellations.customerFreeWindow', o.pickupZoneId ? { zoneId: o.pickupZoneId } : { cityId: o.cityId }, at)).value as number;
    return at.getTime() - accepted.createdAt.getTime() <= window * MS_PER_SECOND;
  }

  private async pickupHoldOver(o: Order, db: Db, at: Date): Promise<boolean> {
    if (o.fulfilmentMethod === 'DELIVERY' || o.fulfilmentStatus !== 'READY_FOR_PICKUP') return false;
    const ready = await db.orderEvent.findFirst({ where: { orderId: o.id, machine: 'FULFILMENT', toState: 'READY_FOR_PICKUP' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    if (!ready) return false;
    const hold = (await this.rules.get('cancellations.pickupHoldTime', o.pickupZoneId ? { zoneId: o.pickupZoneId } : { cityId: o.cityId }, at)).value as number;
    return at.getTime() - ready.createdAt.getTime() >= hold * MS_PER_SECOND;
  }

  /** What would happen if this actor cancelled (or failed) the order now. */
  async evaluate(o: Order, req: SettlementRequest, db: Db = this.prisma, at: Date = new Date()): Promise<{ decision: Decision; fees: CancellationFees; order: PolicyOrder }> {
    const fees = await this.fees(o, db);
    const order = this.policyOrder(o);
    const noRiderAlertOpen = (await db.orderIssue.count({ where: { orderId: o.id, kind: 'NO_RIDER_FOUND', status: { not: 'RESOLVED' } } })) > 0;
    const decision = decide(order, fees, {
      kind: req.kind,
      actor: req.actor.type,
      reasonCode: req.reasonCode,
      fault: req.fault,
      waiveFee: req.waiveFee,
      withinFreeWindow: await this.withinFreeWindow(o, db, at),
      pickupHoldOver: await this.pickupHoldOver(o, db, at),
      noRiderAlertOpen,
    });
    return { decision, fees, order };
  }

  /** The fee preview the customer sees before confirming a cancellation (§16.26, §16.31). */
  async preview(o: Order, actor: SettlementRequest['actor'], reasonCode: string | null = null) {
    const { decision, order } = await this.evaluate(o, { kind: 'CANCELLED', actor, reasonCode });
    const m = (v: bigint) => ({ amountMinor: v.toString(), currency: o.currency });
    if (!decision.allowed) return { allowed: false, refusal: decision.refusal, stage: decision.stage, paid: m(order.paidMinor), fee: m(0n), refund: m(0n), fault: null };
    return { allowed: true, refusal: null, stage: decision.stage, paid: m(order.paidMinor), fee: m(decision.feeMinor), refund: m(decision.refundMinor), fault: decision.fault };
  }

  /**
   * Records the settlement of an order that is being cancelled or failed
   * (`before` is the order as it was). Idempotent: an order is settled once.
   */
  async settle(tx: Tx, before: Order, req: SettlementRequest): Promise<{ settlement: OrderCancellation; decision: Allowed }> {
    const existing = await tx.orderCancellation.findUnique({ where: { orderId: before.id } });
    const { decision, fees, order } = await this.evaluate(before, req, tx);
    if (!decision.allowed) throw new Error(`Settlement refused after the guard passed: ${decision.refusal}`);
    if (existing) return { settlement: existing, decision };
    const riderId = decision.riderCompMinor > 0n ? before.assignedRiderId : null;
    const settlement = await tx.orderCancellation.create({
      data: {
        orderId: before.id,
        kind: req.kind,
        stage: decision.stage,
        actorType: req.actor.type,
        actorId: req.actor.id,
        reasonCode: req.reasonCode ?? null,
        reason: req.reason?.trim() || null,
        fault: decision.fault,
        currency: before.currency,
        paidMinor: order.paidMinor,
        feeMinor: decision.feeMinor,
        refundMinor: decision.refundMinor,
        merchantCompMinor: decision.merchantCompMinor,
        riderCompMinor: decision.riderCompMinor,
        riderId,
        stockConsumed: decision.stockConsumed,
        policy: JSON.parse(
          JSON.stringify({ fees, order, feeDueMinor: decision.feeDueMinor, compensationPayer: decision.compensationPayer, waiveFee: Boolean(req.waiveFee) }, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
        ) as Prisma.InputJsonValue,
      },
    });
    if (decision.refundMinor > 0n) {
      await this.refunds.request(tx, before, {
        amountMinor: decision.refundMinor,
        reason: req.kind === 'FAILED' ? 'ORDER_FAILED' : 'ORDER_CANCELLED',
        idempotencyKey: `settlement-${before.id}`,
        requestedBy: req.actor.id,
        approvedByPolicy: true,
      });
    }
    await this.ledger.post(tx, {
      purpose: req.kind === 'FAILED' ? 'ORDER_FAILURE' : 'ORDER_CANCELLATION',
      sourceType: 'OrderCancellation',
      sourceEventId: before.id,
      countryCode: before.countryCode,
      currency: before.currency,
      orderId: before.id,
      createdBy: req.actor.id ?? 'system',
      lines: this.journalLines(before, order.paidMinor, decision, riderId),
    });
    return { settlement, decision };
  }

  /**
   * The money the customer paid is split into the refund owed back, the
   * compensations owed to the merchant and rider, and what the platform keeps
   * (or pays, when it funds a compensation). Debits positive, credits negative.
   */
  journalLines(o: Order, paidMinor: bigint, d: Allowed, riderId: string | null): JournalLine[] {
    const lines: JournalLine[] = [];
    if (paidMinor > 0n) lines.push({ accountId: Account.providerClearing(o.paymentMethod), amountMinor: paidMinor });
    if (d.refundMinor > 0n) lines.push({ accountId: Account.customerRefunds(), amountMinor: -d.refundMinor });
    if (d.merchantCompMinor > 0n && o.merchantId) lines.push({ accountId: Account.merchantPayable(o.merchantId), amountMinor: -d.merchantCompMinor });
    if (d.riderCompMinor > 0n && riderId) {
      lines.push({ accountId: Account.riderPayable(riderId), amountMinor: -d.riderCompMinor });
      // A merchant at fault pays the rider's compensation (deducted from what it is owed).
      if (d.compensationPayer === 'MERCHANT' && o.merchantId) lines.push({ accountId: Account.merchantPayable(o.merchantId), amountMinor: d.riderCompMinor });
    }
    const rest = -lines.reduce((s, l) => s + l.amountMinor, 0n);
    if (rest < 0n) lines.push({ accountId: Account.platformCommission(), amountMinor: rest });
    if (rest > 0n) lines.push({ accountId: Account.adjustments(), amountMinor: rest });
    return lines;
  }
}

export function presentCancellation(c: OrderCancellation) {
  const m = (v: bigint) => ({ amountMinor: v.toString(), currency: c.currency });
  return { kind: c.kind, stage: c.stage, actorType: c.actorType, reasonCode: c.reasonCode, fault: c.fault, paid: m(c.paidMinor), fee: m(c.feeMinor), refund: m(c.refundMinor), createdAt: c.createdAt.toISOString() };
}
