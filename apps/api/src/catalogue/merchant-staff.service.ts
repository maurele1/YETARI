import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { normalisePhone } from '../auth/identity';
import type { Principal } from '../auth/principal';
import { SessionService } from '../auth/session.service';
import { badRequest, forbidden, notFound } from '../common/errors';
import type { StaffInput, StaffUpdate } from '../contracts/schemas';
import { PrismaService } from '../prisma/prisma.service';
import { STORE_PERMISSIONS, type StorePermission } from './store-access';

/**
 * Merchant staff (§16.15): the owner gives each person permissions per store.
 * A staff member holding STAFF_ADMIN for a store can manage that store's staff,
 * but never grant a permission they do not hold themselves.
 */
@Injectable()
export class MerchantStaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
  ) {}

  private isOwner(p: Principal, merchantId: string) {
    return p.memberships.some((m) => m.role === 'MERCHANT_OWNER' && m.scopeType === 'MERCHANT' && m.scopeId === merchantId);
  }

  /** Permissions the caller may hand out in a store (all for the owner). */
  private grantable(p: Principal, merchantId: string, storeId: string): readonly string[] {
    if (this.isOwner(p, merchantId)) return STORE_PERMISSIONS;
    const m = p.memberships.find((x) => x.role === 'MERCHANT_STAFF' && x.scopeType === 'STORE' && x.scopeId === storeId);
    return m && m.permissions.includes('STAFF_ADMIN') ? m.permissions : [];
  }

  private assertCanGrant(p: Principal, merchantId: string, storeId: string, permissions: readonly string[]) {
    const allowed = this.grantable(p, merchantId, storeId);
    if (allowed.length === 0 || permissions.some((x) => !allowed.includes(x))) throw forbidden('FORBIDDEN');
  }

  /** Merchants the caller belongs to, with their stores and the caller's permissions in each. */
  async mine(p: Principal) {
    const merchantIds = new Set(p.memberships.filter((m) => m.role === 'MERCHANT_OWNER' && m.scopeType === 'MERCHANT').map((m) => m.scopeId));
    const staffStores = p.memberships.filter((m) => m.role === 'MERCHANT_STAFF' && m.scopeType === 'STORE');
    const storeRows = staffStores.length ? await this.prisma.store.findMany({ where: { id: { in: staffStores.map((m) => m.scopeId) } }, select: { merchantId: true } }) : [];
    for (const s of storeRows) merchantIds.add(s.merchantId);
    const merchants = await this.prisma.merchant.findMany({
      where: { id: { in: [...merchantIds] } },
      include: { stores: { where: { archivedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, status: true, cityId: true, verifiedAt: true } } },
      orderBy: { displayName: 'asc' },
    });
    const terms = await this.prisma.legalDocument.findFirst({ where: { kind: 'MERCHANT_TERMS', publishedAt: { lte: new Date() } }, orderBy: { publishedAt: 'desc' }, select: { id: true, version: true } });
    return merchants.map((m) => {
      const owner = this.isOwner(p, m.id);
      return {
        id: m.id,
        displayName: m.displayName,
        type: m.type,
        status: m.status,
        owner,
        terms: terms ? { version: terms.version, accepted: m.termsDocumentId === terms.id } : null,
        stores: m.stores
          .map((s) => ({
            id: s.id,
            name: s.name,
            status: s.status,
            verified: s.verifiedAt !== null,
            permissions: owner ? [...STORE_PERMISSIONS] : (staffStores.find((x) => x.scopeId === s.id)?.permissions ?? []),
          }))
          .filter((s) => owner || s.permissions.length > 0),
      };
    });
  }

  async list(p: Principal, merchantId: string) {
    const stores = await this.prisma.store.findMany({ where: { merchantId }, select: { id: true, name: true } });
    const visible = stores.filter((s) => this.grantable(p, merchantId, s.id).length > 0);
    if (visible.length === 0) throw forbidden('FORBIDDEN');
    const rows = await this.prisma.membership.findMany({
      where: { role: 'MERCHANT_STAFF', scopeType: 'STORE', scopeId: { in: visible.map((s) => s.id) }, status: 'ACTIVE' },
      include: { user: { select: { id: true, displayName: true, phoneE164: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((m) => ({
      membershipId: m.id,
      userId: m.userId,
      name: m.user.displayName,
      phone: m.user.phoneE164,
      storeId: m.scopeId,
      storeName: visible.find((s) => s.id === m.scopeId)?.name ?? '',
      permissions: m.permissions,
    }));
  }

  async add(p: Principal, merchantId: string, input: z.infer<typeof StaffInput>) {
    const merchant = await this.prisma.merchant.findUnique({ where: { id: merchantId }, include: { stores: { select: { id: true } } } });
    if (!merchant) throw notFound('MERCHANT_NOT_FOUND');
    for (const sid of input.storeIds) {
      if (!merchant.stores.some((s) => s.id === sid)) throw badRequest('STORE_NOT_FOUND');
      this.assertCanGrant(p, merchantId, sid, input.permissions);
    }
    const country = await this.prisma.country.findUniqueOrThrow({ where: { code: merchant.countryCode } });
    const phone = normalisePhone(input.phone, country);
    return this.prisma.$transaction(async (tx) => {
      // The person signs in later with a code sent to this number, and accepts the terms then.
      const user =
        (await tx.user.findUnique({ where: { phoneE164: phone } })) ??
        (await tx.user.create({ data: { phoneE164: phone, displayName: input.name ?? null, countryCode: merchant.countryCode, preferredLanguage: country.defaultLanguage } }));
      if (user.id === p.userId) throw badRequest('CANNOT_CHANGE_OWN_ACCESS');
      const out = [];
      for (const storeId of input.storeIds) {
        const existing = await tx.membership.findFirst({ where: { userId: user.id, role: 'MERCHANT_STAFF', scopeType: 'STORE', scopeId: storeId, status: 'ACTIVE' } });
        const m = existing
          ? await tx.membership.update({ where: { id: existing.id }, data: { permissions: input.permissions } })
          : await tx.membership.create({ data: { userId: user.id, role: 'MERCHANT_STAFF', scopeType: 'STORE', scopeId: storeId, permissions: input.permissions, createdBy: p.userId } });
        out.push(m.id);
      }
      await this.audit.record({ actorId: p.userId, action: 'merchant_staff.granted', targetType: 'user', targetId: user.id, after: { merchantId, storeIds: input.storeIds, permissions: input.permissions }, reason: 'staff added', ip: p.ip }, tx);
      return { userId: user.id, membershipIds: out };
    });
  }

  private async membershipFor(p: Principal, merchantId: string, membershipId: string) {
    const m = await this.prisma.membership.findUnique({ where: { id: membershipId } });
    if (!m || m.role !== 'MERCHANT_STAFF' || m.scopeType !== 'STORE' || m.status !== 'ACTIVE') throw notFound('MEMBER_NOT_FOUND');
    const store = await this.prisma.store.findUnique({ where: { id: m.scopeId }, select: { merchantId: true } });
    if (!store || store.merchantId !== merchantId) throw notFound('MEMBER_NOT_FOUND');
    if (m.userId === p.userId) throw badRequest('CANNOT_CHANGE_OWN_ACCESS');
    // Managing someone needs authority over everything they hold here.
    this.assertCanGrant(p, merchantId, m.scopeId, m.permissions);
    return m;
  }

  async update(p: Principal, merchantId: string, membershipId: string, input: z.infer<typeof StaffUpdate>) {
    const m = await this.membershipFor(p, merchantId, membershipId);
    this.assertCanGrant(p, merchantId, m.scopeId, input.permissions);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.membership.update({ where: { id: m.id }, data: { permissions: input.permissions as StorePermission[] } });
      await this.audit.record({ actorId: p.userId, action: 'merchant_staff.changed', targetType: 'membership', targetId: m.id, before: { permissions: m.permissions }, after: { permissions: input.permissions }, reason: 'permissions changed', ip: p.ip }, tx);
      return { membershipId: updated.id, permissions: updated.permissions };
    });
  }

  /** Removal applies at once: every request re-reads memberships, and the person's partner sessions end. */
  async remove(p: Principal, merchantId: string, membershipId: string, reason: string) {
    const m = await this.membershipFor(p, merchantId, membershipId);
    await this.prisma.$transaction(async (tx) => {
      await tx.membership.update({ where: { id: m.id }, data: { status: 'REMOVED' } });
      await this.audit.record({ actorId: p.userId, action: 'merchant_staff.removed', targetType: 'membership', targetId: m.id, before: { permissions: m.permissions, storeId: m.scopeId }, reason, ip: p.ip }, tx);
    });
    const left = await this.prisma.membership.count({ where: { userId: m.userId, role: { in: ['MERCHANT_STAFF', 'MERCHANT_OWNER'] }, status: 'ACTIVE' } });
    if (left === 0) await this.sessions.revokeAllForUser(m.userId, 'merchant-access-removed', { appOnly: 'partner' });
  }
}
