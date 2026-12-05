import { Injectable } from '@nestjs/common';
import { can, canActOnStore, type Principal } from '../auth/principal';
import { forbidden, notFound } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';

/** Merchant staff permissions, granted per store by the owner (§16.15). */
export const STORE_PERMISSIONS = ['ORDERS', 'CATALOGUE', 'STOCK', 'PRICES', 'PROMOTIONS', 'FINANCE_VIEW', 'STAFF_ADMIN'] as const;
export type StorePermission = (typeof STORE_PERMISSIONS)[number];

export interface StoreTarget {
  id: string;
  merchantId: string;
  cityId: string;
  countryCode: string;
  verifiedAt: Date | null;
  currency: string;
}

/**
 * Server-side check for every store action (§2A.2): the merchant's owner, a
 * staff member holding the permission for this store, or platform staff with
 * the admin permission in the store's country or city.
 */
@Injectable()
export class StoreAccess {
  constructor(private readonly prisma: PrismaService) {}

  async target(storeId: string): Promise<StoreTarget> {
    const s = await this.prisma.store.findUnique({ where: { id: storeId }, select: { id: true, merchantId: true, cityId: true, verifiedAt: true, currency: true, merchant: { select: { countryCode: true } } } });
    if (!s) throw notFound('STORE_NOT_FOUND');
    return { id: s.id, merchantId: s.merchantId, cityId: s.cityId, countryCode: s.merchant.countryCode, verifiedAt: s.verifiedAt, currency: s.currency };
  }

  allowed(p: Principal, t: StoreTarget, perm: StorePermission, adminPermission = 'merchants.EDIT'): boolean {
    return canActOnStore(p, t.merchantId, t.id, perm) || can(p, adminPermission, { countryCode: t.countryCode, cityId: t.cityId });
  }

  async check(p: Principal, storeId: string, perm: StorePermission, adminPermission = 'merchants.EDIT'): Promise<StoreTarget> {
    const t = await this.target(storeId);
    if (!this.allowed(p, t, perm, adminPermission)) throw forbidden('FORBIDDEN');
    return t;
  }

  /** Any one of several permissions (e.g. listing products needs CATALOGUE, STOCK or PRICES). */
  async checkAny(p: Principal, storeId: string, perms: readonly StorePermission[]): Promise<StoreTarget> {
    const t = await this.target(storeId);
    if (!perms.some((perm) => this.allowed(p, t, perm))) throw forbidden('FORBIDDEN');
    return t;
  }

  async forProduct(p: Principal, productId: string, perm: StorePermission, adminPermission = 'merchants.EDIT') {
    const product = await this.prisma.product.findUnique({ where: { id: productId }, select: { storeId: true } });
    if (!product) throw notFound('PRODUCT_NOT_FOUND');
    return this.check(p, product.storeId, perm, adminPermission);
  }

  async forVariant(p: Principal, variantId: string, perm: StorePermission, adminPermission = 'merchants.EDIT') {
    const v = await this.prisma.variant.findUnique({ where: { id: variantId }, select: { storeId: true } });
    if (!v) throw notFound('VARIANT_NOT_FOUND');
    return this.check(p, v.storeId, perm, adminPermission);
  }

  /** The merchant's owner (only owners accept terms and manage every store). */
  isOwner(p: Principal, merchantId: string): boolean {
    return p.memberships.some((m) => m.role === 'MERCHANT_OWNER' && m.scopeType === 'MERCHANT' && m.scopeId === merchantId);
  }
}
