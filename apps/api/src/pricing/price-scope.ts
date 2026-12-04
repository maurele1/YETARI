import { Injectable } from '@nestjs/common';
import { badRequest, notFound } from '../common/errors';
import type { MerchantType, ScopeLevel } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import type { TargetScope } from '../auth/principal';

/** Where a price is being read (§16.38): most specific wins, branch → merchant → merchant type → zone → city → country. */
export interface PriceContext {
  countryCode: string;
  cityId?: string | null;
  zoneId?: string | null;
  merchantType?: MerchantType | null;
  merchantId?: string | null;
  storeId?: string | null;
  service: string;
}

export interface PriceScopeRef {
  level: ScopeLevel;
  id: string;
}

export interface PriceScopeInfo {
  countryCode: string;
  currency: string;
  timeZone: string;
  /** The context of the scope itself, to compare a change with the value in force there. */
  context: Omit<PriceContext, 'service'>;
  /** For permission checks (§16.25): a merchant/branch belongs to its country/city. */
  target: TargetScope;
}

const MERCHANT_TYPES: readonly MerchantType[] = ['RESTAURANT', 'GROCERY', 'SHOP', 'PHARMACY'];

export const merchantTypeScopeId = (countryCode: string, type: MerchantType) => `${countryCode}:${type}`;

export function priceChain(ctx: PriceContext): PriceScopeRef[] {
  const chain: PriceScopeRef[] = [];
  if (ctx.storeId) chain.push({ level: 'BRANCH', id: ctx.storeId });
  if (ctx.merchantId) chain.push({ level: 'MERCHANT', id: ctx.merchantId });
  if (ctx.merchantType) chain.push({ level: 'MERCHANT_TYPE', id: merchantTypeScopeId(ctx.countryCode, ctx.merchantType) });
  if (ctx.zoneId) chain.push({ level: 'ZONE', id: ctx.zoneId });
  if (ctx.cityId) chain.push({ level: 'CITY', id: ctx.cityId });
  chain.push({ level: 'COUNTRY', id: ctx.countryCode });
  return chain;
}

@Injectable()
export class PriceScopeService {
  constructor(private readonly prisma: PrismaService) {}

  async country(code: string) {
    const c = await this.prisma.country.findUnique({ where: { code }, select: { code: true, currency: true, timeZone: true } });
    if (!c) throw notFound('COUNTRY_NOT_FOUND');
    return c;
  }

  /** Describes a price scope; 404 when it does not exist. Prices always have a country (currency). */
  async describe(level: ScopeLevel, id: string): Promise<PriceScopeInfo> {
    switch (level) {
      case 'COUNTRY': {
        const c = await this.country(id);
        return { countryCode: c.code, currency: c.currency, timeZone: c.timeZone, context: { countryCode: c.code }, target: { countryCode: c.code } };
      }
      case 'CITY':
        return this.city(id);
      case 'ZONE': {
        const z = await this.prisma.zone.findFirst({ where: { id, archivedAt: null }, select: { id: true, cityId: true } });
        if (!z) throw notFound('ZONE_NOT_FOUND');
        const city = await this.city(z.cityId);
        return { ...city, context: { ...city.context, zoneId: z.id } };
      }
      case 'MERCHANT_TYPE': {
        const [code, type] = id.split(':');
        if (!code || !type || !MERCHANT_TYPES.includes(type as MerchantType)) throw badRequest('SCOPE_INVALID');
        const c = await this.country(code);
        return {
          countryCode: c.code,
          currency: c.currency,
          timeZone: c.timeZone,
          context: { countryCode: c.code, merchantType: type as MerchantType },
          target: { countryCode: c.code },
        };
      }
      case 'MERCHANT': {
        const m = await this.prisma.merchant.findUnique({ where: { id }, select: { id: true, countryCode: true, type: true } });
        if (!m) throw notFound('MERCHANT_NOT_FOUND');
        const c = await this.country(m.countryCode);
        return {
          countryCode: c.code,
          currency: c.currency,
          timeZone: c.timeZone,
          context: { countryCode: c.code, merchantType: m.type, merchantId: m.id },
          target: { countryCode: c.code },
        };
      }
      case 'BRANCH': {
        const s = await this.prisma.store.findUnique({ where: { id }, select: { id: true, cityId: true, zoneId: true, merchant: { select: { id: true, type: true } } } });
        if (!s) throw notFound('STORE_NOT_FOUND');
        const city = await this.city(s.cityId);
        return {
          ...city,
          context: { ...city.context, zoneId: s.zoneId, merchantType: s.merchant.type, merchantId: s.merchant.id, storeId: s.id },
        };
      }
      default:
        throw badRequest('SCOPE_INVALID');
    }
  }

  private async city(id: string): Promise<PriceScopeInfo> {
    const city = await this.prisma.city.findUnique({
      where: { id },
      select: { id: true, timeZone: true, country: { select: { code: true, currency: true, timeZone: true } } },
    });
    if (!city) throw notFound('CITY_NOT_FOUND');
    return {
      countryCode: city.country.code,
      currency: city.country.currency,
      timeZone: city.timeZone ?? city.country.timeZone,
      context: { countryCode: city.country.code, cityId: city.id },
      target: { countryCode: city.country.code, cityId: city.id },
    };
  }

  /** Time zone used for time rules at a context. */
  async timeZoneFor(ctx: Pick<PriceContext, 'countryCode' | 'cityId'>): Promise<string> {
    if (ctx.cityId) return (await this.city(ctx.cityId)).timeZone;
    return (await this.country(ctx.countryCode)).timeZone;
  }
}
