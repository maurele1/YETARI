import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { ScopeLevel } from './registry';
import { PrismaService } from '../prisma/prisma.service';

/** Where a rule is being read: the most specific known place wins (§16.39). */
export interface ScopeContext {
  countryCode?: string;
  cityId?: string;
  zoneId?: string;
}

export interface ScopeRef {
  level: ScopeLevel;
  id: string;
}

export interface ResolvedScope {
  /** Most specific first, ending with PLATFORM "*". */
  chain: ScopeRef[];
  countryCode: string | null;
  currency: string | null;
  timeZone: string;
}

export const PLATFORM_SCOPE: ScopeRef = { level: 'PLATFORM', id: '*' };
const PLATFORM_TIME_ZONE = 'UTC';

@Injectable()
export class ScopeService {
  constructor(private readonly prisma: PrismaService) {}

  /** Builds zone → city → country → platform from whatever the caller knows. */
  async resolve(ctx: ScopeContext): Promise<ResolvedScope> {
    let { countryCode, cityId } = ctx;
    const chain: ScopeRef[] = [];
    let cityTimeZone: string | null = null;

    if (ctx.zoneId) {
      const zone = await this.prisma.zone.findFirst({
        where: { id: ctx.zoneId, archivedAt: null },
        select: { id: true, cityId: true },
      });
      if (!zone) throw new NotFoundException(`Zone ${ctx.zoneId} not found`);
      if (cityId && cityId !== zone.cityId) throw new BadRequestException('Zone does not belong to the given city');
      cityId = zone.cityId;
      chain.push({ level: 'ZONE', id: zone.id });
    }
    if (cityId) {
      const city = await this.prisma.city.findUnique({
        where: { id: cityId },
        select: { id: true, countryCode: true, timeZone: true },
      });
      if (!city) throw new NotFoundException(`City ${cityId} not found`);
      if (countryCode && countryCode !== city.countryCode) {
        throw new BadRequestException('City does not belong to the given country');
      }
      countryCode = city.countryCode;
      cityTimeZone = city.timeZone;
      chain.push({ level: 'CITY', id: city.id });
    }
    let currency: string | null = null;
    let timeZone = PLATFORM_TIME_ZONE;
    if (countryCode) {
      const country = await this.prisma.country.findUnique({
        where: { code: countryCode },
        select: { code: true, currency: true, timeZone: true },
      });
      if (!country) throw new NotFoundException(`Country ${countryCode} not found`);
      currency = country.currency;
      timeZone = cityTimeZone ?? country.timeZone;
      chain.push({ level: 'COUNTRY', id: country.code });
    }
    chain.push(PLATFORM_SCOPE);
    return { chain, countryCode: countryCode ?? null, currency, timeZone };
  }

  /** Context for a scope where an override is being written. */
  async contextFor(level: ScopeLevel, id: string): Promise<ScopeContext> {
    switch (level) {
      case 'PLATFORM':
        if (id !== '*') throw new BadRequestException('PLATFORM scope id must be "*"');
        return {};
      case 'COUNTRY':
        return { countryCode: id };
      case 'CITY':
        return { cityId: id };
      case 'ZONE':
        return { zoneId: id };
      default:
        throw new BadRequestException(`${level} overrides become available once merchants exist (step 1.4)`);
    }
  }
}
