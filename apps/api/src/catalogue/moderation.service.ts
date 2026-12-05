import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { conflict, notFound } from '../common/errors';
import type { ProductReportInput } from '../contracts/schemas';
import { PrismaService } from '../prisma/prisma.service';
import type { Actor } from '../rules/rules.service';
import { customerProductWhere } from './products.service';

const QUEUE_PAGE = 100; // not-a-rule: list page size

/**
 * Catalogue moderation (§16.15): products in restricted classes wait for an
 * admin decision; customers report products; an admin can unpublish with an
 * audited reason (§16.11).
 */
@Injectable()
export class ModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private scopeOf(storeId: string) {
    return this.prisma.store.findUniqueOrThrow({ where: { id: storeId }, select: { cityId: true, merchant: { select: { countryCode: true } } } });
  }

  async productScope(productId: string) {
    const p = await this.prisma.product.findUnique({ where: { id: productId }, select: { storeId: true } });
    if (!p) throw notFound('PRODUCT_NOT_FOUND');
    const s = await this.scopeOf(p.storeId);
    return { countryCode: s.merchant.countryCode, cityId: s.cityId };
  }

  pendingProducts() {
    return this.prisma.product.findMany({
      where: { moderationStatus: 'PENDING', status: { not: 'ARCHIVED' } },
      orderBy: { updatedAt: 'asc' },
      take: QUEUE_PAGE,
      select: { id: true, nameFr: true, nameEn: true, itemClass: true, updatedAt: true, store: { select: { id: true, name: true, cityId: true, merchant: { select: { countryCode: true, displayName: true } } } } },
    });
  }

  async decideProduct(id: string, approve: boolean, reason: string, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const p = await tx.product.findUnique({ where: { id } });
      if (!p) throw notFound('PRODUCT_NOT_FOUND');
      if (p.moderationStatus !== 'PENDING') throw conflict('ALREADY_DECIDED');
      const status = approve ? 'APPROVED' : 'REJECTED';
      await tx.product.update({ where: { id }, data: { moderationStatus: status, moderationNote: reason } });
      await this.audit.record({ actorId: actor.id, action: `product.moderation_${status.toLowerCase()}`, targetType: 'product', targetId: id, before: { moderationStatus: p.moderationStatus }, after: { moderationStatus: status }, reason, ip: actor.ip }, tx);
      return { id, moderationStatus: status };
    });
  }

  /** Unpublish hides the product from customers at once; publish undoes it. Both need a reason. */
  async setPublished(id: string, published: boolean, reason: string, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const p = await tx.product.findUnique({ where: { id } });
      if (!p) throw notFound('PRODUCT_NOT_FOUND');
      await tx.product.update({ where: { id }, data: published ? { unpublishedAt: null, unpublishedReason: null, version: { increment: 1 } } : { unpublishedAt: p.unpublishedAt ?? new Date(), unpublishedReason: reason, version: { increment: 1 } } });
      await this.audit.record({ actorId: actor.id, action: published ? 'product.republished' : 'product.unpublished', targetType: 'product', targetId: id, before: { unpublished: p.unpublishedAt !== null }, after: { unpublished: !published }, reason, ip: actor.ip }, tx);
      return { id, unpublished: !published };
    });
  }

  /** A customer reports a product they can see. One open report per person and product. */
  async report(productId: string, reporterId: string, input: z.infer<typeof ProductReportInput>) {
    const p = await this.prisma.product.findFirst({ where: { id: productId, ...customerProductWhere }, select: { id: true } });
    if (!p) throw notFound('PRODUCT_NOT_FOUND');
    const open = await this.prisma.productReport.findFirst({ where: { productId, reporterId, status: 'OPEN' } });
    if (open) return { id: open.id, status: open.status };
    const r = await this.prisma.productReport.create({ data: { productId, reporterId, reason: input.reason, note: input.note ?? null } });
    return { id: r.id, status: r.status };
  }

  reports() {
    return this.prisma.productReport.findMany({
      where: { status: 'OPEN' },
      orderBy: { createdAt: 'asc' },
      take: QUEUE_PAGE,
      include: { product: { select: { id: true, nameFr: true, nameEn: true, unpublishedAt: true, store: { select: { id: true, name: true, cityId: true, merchant: { select: { countryCode: true } } } } } } },
    });
  }

  async reportScope(id: string) {
    const r = await this.prisma.productReport.findUnique({ where: { id }, select: { productId: true } });
    if (!r) throw notFound('REPORT_NOT_FOUND');
    return this.productScope(r.productId);
  }

  /** DISMISS closes the report; UNPUBLISH also hides the product. Other open reports on it close too. */
  async handleReport(id: string, action: 'DISMISS' | 'UNPUBLISH', reason: string, actor: Actor) {
    const r = await this.prisma.productReport.findUnique({ where: { id } });
    if (!r) throw notFound('REPORT_NOT_FOUND');
    if (r.status !== 'OPEN') throw conflict('ALREADY_DECIDED');
    if (action === 'UNPUBLISH') await this.setPublished(r.productId, false, reason, actor);
    await this.prisma.$transaction(async (tx) => {
      const status = action === 'UNPUBLISH' ? 'ACTIONED' : 'DISMISSED';
      const where = action === 'UNPUBLISH' ? { productId: r.productId, status: 'OPEN' as const } : { id };
      await tx.productReport.updateMany({ where, data: { status, handledBy: actor.id, handledAt: new Date() } });
      await this.audit.record({ actorId: actor.id, action: `product_report.${status.toLowerCase()}`, targetType: 'product_report', targetId: id, after: { action }, reason, ip: actor.ip }, tx);
    });
    return { id, status: action === 'UNPUBLISH' ? 'ACTIONED' : 'DISMISSED' };
  }
}
