import { Injectable } from '@nestjs/common';
import { badRequest, conflict, notFound } from '../common/errors';
import type { Prisma } from '../generated/prisma/client';
import type { StockMovementKind } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

export interface StockChange {
  variantId: string;
  kind: StockMovementKind;
  /** Positive number of units. */
  units: number;
  /** Signed, for ADJUSTED only (other kinds take their sign from the kind). */
  delta?: number;
  reason?: string | null;
  orderId?: string | null;
  actorId?: string | null;
}

const SIGN: Record<Exclude<StockMovementKind, 'ADJUSTED'>, -1 | 0 | 1> = { RECEIVED: 1, RETURNED: 1, RELEASED: 1, RESERVED: -1, SOLD: 0 };

/**
 * Stock per variant per store (§16.15). Every change is an append-only
 * StockMovement; Variant.stockQuantity is the cached sum, updated in the same
 * transaction by a conditional UPDATE so two orders can never take the last
 * unit (§2A.7). The database checks the cache against the movements at commit.
 */
@Injectable()
export class StockService {
  constructor(private readonly prisma: PrismaService) {}

  /** Applies one movement atomically. Throws OUT_OF_STOCK when the quantity would go below zero. */
  async apply(tx: Tx, c: StockChange) {
    if (!Number.isInteger(c.units) || c.units <= 0) throw badRequest('STOCK_QUANTITY_INVALID');
    const delta = c.kind === 'ADJUSTED' ? (c.delta ?? 0) : SIGN[c.kind] * c.units;
    if (c.kind === 'ADJUSTED') {
      if (delta === 0 || Math.abs(delta) !== c.units) throw badRequest('STOCK_QUANTITY_INVALID');
      if (!c.reason?.trim()) throw badRequest('REASON_REQUIRED');
    }
    const variant = await tx.variant.findUnique({ where: { id: c.variantId }, select: { id: true, storeId: true, trackInventory: true, lowStockThreshold: true } });
    if (!variant) throw notFound('VARIANT_NOT_FOUND');
    // Releasing or closing an existing reservation still works if tracking was switched off meanwhile.
    if (!variant.trackInventory && (c.kind === 'RECEIVED' || c.kind === 'ADJUSTED' || c.kind === 'RESERVED')) throw badRequest('STOCK_NOT_TRACKED', { variantId: c.variantId });
    // Stock moves do not bump the variant version: quotes stay valid; availability is re-checked at reservation.
    if (delta !== 0) {
      // Conditional update: fails (count 0) if the result would be negative, even under concurrency.
      const r =
        delta < 0
          ? await tx.variant.updateMany({ where: { id: variant.id, stockQuantity: { gte: -delta } }, data: { stockQuantity: { increment: delta } } })
          : await tx.variant.updateMany({ where: { id: variant.id }, data: { stockQuantity: { increment: delta } } });
      if (r.count === 0) throw conflict('OUT_OF_STOCK', { variantId: variant.id });
    }
    await tx.stockMovement.create({
      data: { variantId: variant.id, storeId: variant.storeId, kind: c.kind, delta, units: c.units, reason: c.reason?.trim() || null, orderId: c.orderId ?? null, actorId: c.actorId ?? null },
    });
    await this.checkLowStock(tx, variant.id);
  }

  /** Sets the counted quantity (stock take): one ADJUSTED movement for the difference. */
  async setCount(tx: Tx, variantId: string, quantity: number, reason: string, actorId: string | null) {
    if (!Number.isInteger(quantity) || quantity < 0) throw badRequest('STOCK_QUANTITY_INVALID');
    const v = await tx.variant.findUnique({ where: { id: variantId }, select: { stockQuantity: true } });
    if (!v) throw notFound('VARIANT_NOT_FOUND');
    const diff = quantity - v.stockQuantity;
    if (diff === 0) return;
    await this.apply(tx, { variantId, kind: 'ADJUSTED', units: Math.abs(diff), delta: diff, reason, actorId });
  }

  /** Opens an alert when a tracked variant falls to its threshold; resolves it when stock is back above. */
  private async checkLowStock(tx: Tx, variantId: string) {
    const v = await tx.variant.findUniqueOrThrow({ where: { id: variantId }, select: { id: true, storeId: true, stockQuantity: true, lowStockThreshold: true, archivedAt: true } });
    const low = v.lowStockThreshold !== null && v.archivedAt === null && v.stockQuantity <= v.lowStockThreshold;
    const open = await tx.stockAlert.findFirst({ where: { variantId, resolvedAt: null }, select: { id: true } });
    if (low && !open) await tx.stockAlert.create({ data: { storeId: v.storeId, variantId, quantity: v.stockQuantity, threshold: v.lowStockThreshold as number } });
    if (!low && open) await tx.stockAlert.update({ where: { id: open.id }, data: { resolvedAt: new Date() } });
  }

  /** Re-evaluates the alert after a threshold change. */
  refreshAlert(tx: Tx, variantId: string) {
    return this.checkLowStock(tx, variantId);
  }

  // ───────────── Orders ─────────────

  /**
   * Reserves every tracked variant of an order when it is PLACED. Variants are
   * locked in id order so concurrent orders cannot deadlock. Untracked variants
   * (simple in-stock toggle) need no reservation.
   */
  async reserveForOrder(tx: Tx, orderId: string) {
    const items = await tx.orderItem.findMany({ where: { orderId, status: 'ACTIVE', variantId: { not: null } }, select: { variantId: true, quantity: true } });
    const units = new Map<string, number>();
    for (const i of items) units.set(i.variantId as string, (units.get(i.variantId as string) ?? 0) + i.quantity);
    const tracked = await tx.variant.findMany({ where: { id: { in: [...units.keys()] }, trackInventory: true }, select: { id: true }, orderBy: { id: 'asc' } });
    for (const v of tracked) await this.apply(tx, { variantId: v.id, kind: 'RESERVED', units: units.get(v.id) as number, orderId, reason: 'ORDER_PLACED' });
  }

  /** Units still reserved for an order, per variant (reserved − released − sold). */
  async outstanding(tx: Tx, orderId: string, variantId?: string): Promise<Map<string, number>> {
    const rows = await tx.stockMovement.groupBy({ by: ['variantId', 'kind'], where: { orderId, ...(variantId ? { variantId } : {}) }, _sum: { units: true } });
    const out = new Map<string, number>();
    for (const r of rows) {
      const n = r._sum.units ?? 0;
      const sign = r.kind === 'RESERVED' ? 1 : r.kind === 'RELEASED' || r.kind === 'SOLD' ? -1 : 0;
      out.set(r.variantId, (out.get(r.variantId) ?? 0) + sign * n);
    }
    for (const [k, v] of out) if (v <= 0) out.delete(k);
    return out;
  }

  /** Cancellation or failure before pickup: every unit still reserved goes back to stock. Safe to repeat. */
  async releaseForOrder(tx: Tx, orderId: string, reason: string, variantId?: string, maxUnits?: number) {
    const out = await this.outstanding(tx, orderId, variantId);
    for (const [vid, units] of [...out].sort(([a], [b]) => a.localeCompare(b))) {
      const n = maxUnits === undefined ? units : Math.min(units, maxUnits);
      if (n > 0) await this.apply(tx, { variantId: vid, kind: 'RELEASED', units: n, orderId, reason });
    }
  }

  /** Goods of a failed delivery are back at the store (§16.27): sold units return to stock. Safe to repeat. */
  async returnForOrder(tx: Tx, orderId: string, actorId: string | null): Promise<number> {
    const rows = await tx.stockMovement.groupBy({ by: ['variantId', 'kind'], where: { orderId, kind: { in: ['SOLD', 'RETURNED'] } }, _sum: { units: true } });
    const left = new Map<string, number>();
    for (const r of rows) left.set(r.variantId, (left.get(r.variantId) ?? 0) + (r.kind === 'SOLD' ? 1 : -1) * (r._sum.units ?? 0));
    let n = 0;
    for (const [vid, units] of [...left].sort(([a], [b]) => a.localeCompare(b))) {
      if (units <= 0) continue;
      await this.apply(tx, { variantId: vid, kind: 'RETURNED', units, orderId, reason: 'RETURNED_TO_STORE', actorId });
      n += units;
    }
    return n;
  }

  /** Handover to the rider or customer: reservations become SOLD. Safe to repeat. */
  async sellForOrder(tx: Tx, orderId: string, reason = 'HANDED_OVER') {
    const out = await this.outstanding(tx, orderId);
    for (const [vid, units] of out) await this.apply(tx, { variantId: vid, kind: 'SOLD', units, orderId, reason });
  }
}
