import type { Equipment, VehicleType } from '../rules/registry';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { GeoRepository } from '../geo/geo.repository';
import { orderInclude, presentOrder } from '../orders/orders.service';
import { TERMINAL_FULFILMENT } from '../orders/state/transitions';
import { PrismaService } from '../prisma/prisma.service';
import { DispatchService } from './dispatch.service';

const PAGE = 50; // not-a-rule: admin list page size
const RIDERS_LIMIT = 500; // not-a-rule: riders listed per city on one screen

/**
 * The operations screens' data (§9, §12.1): live orders with their store,
 * rider and pending offer; riders with availability, last position and its
 * time (stale shown as stale) and their active job.
 */
@Injectable()
export class AdminDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoRepository,
    private readonly dispatch: DispatchService,
  ) {}

  async orders(q: { city: string; view: 'active' | 'all' | 'needsRider'; cursor?: string; limit?: number; ids?: string[] }) {
    const take = q.limit ?? PAGE;
    const where: Prisma.OrderWhereInput = { cityId: q.city, ...(q.ids ? { id: { in: q.ids } } : {}) };
    if (q.view === 'active') where.fulfilmentStatus = { notIn: [...TERMINAL_FULFILMENT, 'CREATED'] };
    if (q.view === 'needsRider') {
      where.fulfilmentMethod = 'DELIVERY';
      where.fulfilmentStatus = { in: ['PLACED', 'MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'] };
      where.assignmentStatus = { in: ['UNASSIGNED', 'EXPIRED', 'RELEASED', 'OFFERED'] };
    }
    const rows = await this.prisma.order.findMany({
      where,
      include: orderInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, take);
    const storeIds = [...new Set(page.map((o) => o.storeId).filter((x): x is string => x !== null))];
    const offers = await this.prisma.dispatchOffer.findMany({ where: { orderId: { in: page.map((o) => o.id) }, outcome: 'PENDING', expiresAt: { gt: new Date() } } });
    const riderIds = [...new Set([...page.map((o) => o.assignedRiderId), ...offers.map((o) => o.riderId)].filter((x): x is string => x !== null))];
    const [stores, users, presences] = await Promise.all([
      this.prisma.store.findMany({ where: { id: { in: storeIds } }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { id: { in: riderIds } }, select: { id: true, displayName: true } }),
      this.prisma.riderPresence.findMany({ where: { userId: { in: riderIds } } }),
    ]);
    const storeName = new Map(stores.map((s) => [s.id, s.name]));
    const name = new Map(users.map((u) => [u.id, u.displayName]));
    const presence = new Map(presences.map((r) => [r.userId, r]));
    const freshness = await this.dispatch.locationFreshness(q.city);
    const items = page.map((o) => {
      const offer = offers.find((f) => f.orderId === o.id && f.assignmentVersion === o.assignmentVersion);
      const r = o.assignedRiderId ? presence.get(o.assignedRiderId) : undefined;
      return {
        ...presentOrder(o),
        store: o.storeId ? { id: o.storeId, name: storeName.get(o.storeId) ?? '' } : null,
        rider: o.assignedRiderId
          ? { id: o.assignedRiderId, name: name.get(o.assignedRiderId) ?? null, locationAt: r?.locationAt?.toISOString() ?? null, stale: this.dispatch.isStale(r?.locationAt ?? null, freshness) }
          : null,
        pendingOffer: offer && o.assignmentStatus === 'OFFERED' ? { riderId: offer.riderId, riderName: name.get(offer.riderId) ?? null, expiresAt: offer.expiresAt.toISOString(), automatic: offer.offeredBy === null } : null,
        needsRiderSince: o.assignmentStatus !== 'ASSIGNED' ? (o.dispatchEscalatedAt?.toISOString() ?? null) : null,
      };
    });
    return { items, nextCursor: rows.length > take ? (page[page.length - 1]?.id ?? null) : null };
  }

  /** Every offer of an order, newest first, with the dispatcher's reasoning (§16.18). */
  async offers(orderId: string) {
    const rows = await this.prisma.dispatchOffer.findMany({ where: { orderId }, orderBy: { createdAt: 'desc' } });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.riderId))] } }, select: { id: true, displayName: true } });
    const name = new Map(users.map((u) => [u.id, u.displayName]));
    return rows.map((r) => ({
      id: r.id,
      riderId: r.riderId,
      riderName: name.get(r.riderId) ?? null,
      outcome: r.outcome,
      offeredBy: r.offeredBy,
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
      respondedAt: r.respondedAt?.toISOString() ?? null,
      radiusMeters: r.radiusMeters,
      distanceMeters: r.distanceMeters,
      etaSeconds: r.etaSeconds,
      scoring: r.scoring ? (({ rules: _rules, ...rest }) => rest)(r.scoring as Record<string, unknown>) : null,
    }));
  }

  async riders(cityId: string, showPhones: boolean) {
    const members = await this.prisma.membership.findMany({
      where: { role: 'RIDER', status: 'ACTIVE', scopeType: 'CITY', scopeId: cityId },
      select: { userId: true, user: { select: { displayName: true, phoneE164: true } } },
      take: RIDERS_LIMIT,
    });
    const ids = members.map((m) => m.userId);
    const [presences, locations, jobs, profiles, expired] = await Promise.all([
      this.prisma.riderPresence.findMany({ where: { userId: { in: ids } } }),
      this.geo.riderLocations(ids),
      this.prisma.order.findMany({
        where: { assignedRiderId: { in: ids }, assignmentStatus: 'ASSIGNED', fulfilmentStatus: { notIn: [...TERMINAL_FULFILMENT] } },
        select: { id: true, number: true, fulfilmentStatus: true, assignedRiderId: true },
      }),
      this.prisma.riderProfile.findMany({ where: { userId: { in: ids } }, select: { userId: true, status: true, vehicleType: true, equipment: true } }),
      this.prisma.riderDocument.findMany({ where: { userId: { in: ids }, expiresAt: { lte: new Date() } }, select: { userId: true } }),
    ]);
    const presence = new Map(presences.map((p) => [p.userId, p]));
    const approval = new Map(profiles.map((p) => [p.userId, p.status]));
    const vehicle = new Map(profiles.map((p) => [p.userId, p]));
    const blocked = new Set(expired.map((d) => d.userId));
    const freshness = await this.dispatch.locationFreshness(cityId);
    return members
      .map((m) => {
        const p = presence.get(m.userId);
        const job = jobs.find((j) => j.assignedRiderId === m.userId);
        return {
          id: m.userId,
          name: m.user.displayName,
          phone: showPhones ? m.user.phoneE164 : null,
          availability: p?.availability ?? 'OFFLINE',
          location: locations.get(m.userId) ?? null,
          locationAt: p?.locationAt?.toISOString() ?? null,
          stale: this.dispatch.isStale(p?.locationAt ?? null, freshness),
          activeOrder: job ? { id: job.id, number: job.number, fulfilmentStatus: job.fulfilmentStatus } : null,
          approval: approval.get(m.userId) ?? 'APPLIED',
          documentsExpired: blocked.has(m.userId),
          vehicleType: (vehicle.get(m.userId)?.vehicleType ?? 'MOTO') as VehicleType,
          equipment: (vehicle.get(m.userId)?.equipment ?? []) as Equipment[],
        };
      })
      .sort((a, b) => (a.availability === b.availability ? (a.name ?? '').localeCompare(b.name ?? '') : a.availability === 'ONLINE' ? -1 : 1));
  }
}
