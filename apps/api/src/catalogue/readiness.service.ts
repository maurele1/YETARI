import { Injectable } from '@nestjs/common';
import type { FulfilmentMethod, MerchantType, OrderType } from '../generated/prisma/enums';
import { RedisService } from '../infra/redis.service';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import { ScopeService } from '../rules/scope.service';
import { SwitchesService } from '../switches/switches.service';

export const SERVICE_MODULE: Record<OrderType, string> = {
  FOOD: 'restaurantDelivery',
  GROCERY: 'grocery',
  SHOP: 'shops',
  PHARMACY: 'pharmacy',
  PARCEL: 'parcels',
};

export const ORDER_TYPE_OF_MERCHANT: Record<MerchantType, OrderType> = {
  RESTAURANT: 'FOOD',
  GROCERY: 'GROCERY',
  SHOP: 'SHOP',
  PHARMACY: 'PHARMACY',
};

export type Unavailability = 'MODULE_OFF' | 'PARTNERS_NOT_READY';

export interface ServiceAvailability {
  available: boolean;
  reason: Unavailability | null;
  /** Modules that are off (kill switch, drain or dependency) at this place. */
  modulesOff: string[];
  partners: { approved: number; online: number; minApproved: number; minOnline: number } | null;
}

/** Riders currently online per city. Filled by the rider app from step 1.7; empty until then. */
export const riderPresenceKey = (cityId: string) => `presence:riders:${cityId}`;

/**
 * Feature switches and readiness (§16.29): a service is offered at a place only
 * when its modules are on there (country → city → zone, kill switch included)
 * and, for deliveries, enough eligible partners are approved and online.
 */
@Injectable()
export class ReadinessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
    private readonly scopes: ScopeService,
    private readonly switches: SwitchesService,
    private readonly redis: RedisService,
  ) {}

  modulesFor(type: OrderType, method: FulfilmentMethod): string[] {
    const mods = [SERVICE_MODULE[type], 'orderingCore'];
    if (method === 'DELIVERY') mods.push('deliveryDispatch');
    if (method === 'PICKUP') mods.push('pickup');
    if (method === 'DINE_IN') mods.push('dineIn');
    return [...new Set(mods)];
  }

  async check(type: OrderType, method: FulfilmentMethod, place: { countryCode: string; cityId: string; zoneIds: readonly string[] }, at: Date = new Date()): Promise<ServiceAvailability> {
    const wanted = this.modulesFor(type, method);
    const modulesOff = new Set<string>();
    const zones = place.zoneIds.length > 0 ? place.zoneIds : [null];
    for (const zoneId of zones) {
      const scope = await this.scopes.resolve(zoneId ? { zoneId } : { cityId: place.cityId });
      const status = await this.switches.evaluate(scope, at);
      for (const m of wanted) if (!status.get(m)?.available) modulesOff.add(m);
    }
    if (modulesOff.size > 0) return { available: false, reason: 'MODULE_OFF', modulesOff: [...modulesOff], partners: null };
    if (method !== 'DELIVERY') return { available: true, reason: null, modulesOff: [], partners: null };

    const ctx = { cityId: place.cityId };
    const [minApproved, minOnline, approved, online] = await Promise.all([
      this.rules.get('services.readiness.minApprovedPartners', ctx, at),
      this.rules.get('services.readiness.minOnlinePartners', ctx, at),
      this.approvedRiders(place.countryCode, place.cityId),
      this.onlineRiders(place.cityId),
    ]);
    const partners = { approved, online, minApproved: minApproved.value as number, minOnline: minOnline.value as number };
    const ready = approved >= partners.minApproved && online >= partners.minOnline;
    return { available: ready, reason: ready ? null : 'PARTNERS_NOT_READY', modulesOff: [], partners };
  }

  /** Approved riders for the city (rider approval and documents arrive in step 1.9: active RIDER memberships until then). */
  private approvedRiders(countryCode: string, cityId: string): Promise<number> {
    return this.prisma.membership.count({
      where: {
        role: 'RIDER',
        status: 'ACTIVE',
        OR: [
          { scopeType: 'CITY', scopeId: cityId },
          { scopeType: 'COUNTRY', scopeId: countryCode },
        ],
      },
    });
  }

  private async onlineRiders(cityId: string): Promise<number> {
    try {
      if (!(await this.redis.ping())) return 0;
      return await this.redis.client.scard(riderPresenceKey(cityId));
    } catch {
      return 0;
    }
  }
}
