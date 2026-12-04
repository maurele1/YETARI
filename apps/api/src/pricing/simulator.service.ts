import { Injectable } from '@nestjs/common';
import { isCurrencyCode } from '@yetari/money';
import { badRequest } from '../common/errors';
import { GeoRepository, type LatLng } from '../geo/geo.repository';
import { RoutingService } from '../maps/routing.service';
import { PrismaService } from '../prisma/prisma.service';
import { computeFees, type FeeResult } from './calculator';
import { MatrixService } from './matrix.service';
import { PricingService, type CandidateChange, type PriceChangeInput } from './pricing.service';
import { PRICE_TYPES } from './registry';

export interface SimulationSample {
  pickup: LatLng;
  dropoff: LatLng;
  service: string;
  subtotalMinor: string;
  fulfilmentMethod?: 'DELIVERY' | 'PICKUP';
  at?: string;
}

const money = (amountMinor: bigint, currency: string) => ({ amountMinor: amountMinor.toString(), currency });
const ALL_KEYS = PRICE_TYPES.map((p) => p.key);

/**
 * Pricing simulator (§16.38 "Preview / simulator"): example quotes with the
 * current prices and with a proposed change, plus how many zones and stores
 * the change reaches. Nothing is saved.
 */
@Injectable()
export class SimulatorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
    private readonly matrix: MatrixService,
    private readonly routing: RoutingService,
    private readonly geo: GeoRepository,
  ) {}

  async simulate(change: PriceChangeInput, samples: readonly SimulationSample[]) {
    const p = await this.pricing.prepare({ ...change, reason: change.reason || 'simulation' });
    const candidate: CandidateChange = {
      id: 'simulation',
      version: 0,
      createdAt: new Date(),
      ...p.stream,
      timeWindow: p.tw.window as never,
      value: p.value as never,
      effectiveTo: p.effectiveTo,
    };
    const results = [];
    for (const s of samples) {
      const at = s.at ? new Date(s.at) : p.effectiveFrom;
      if (Number.isNaN(at.getTime())) throw badRequest('DATE_INVALID');
      const zone = await this.geo.operatingZoneAt(s.pickup);
      const dropZone = await this.geo.operatingZoneAt(s.dropoff);
      if (!zone || !dropZone) {
        results.push({ sample: s, error: 'OUT_OF_ZONE' });
        continue;
      }
      const city = await this.prisma.city.findUniqueOrThrow({ where: { id: zone.cityId }, include: { country: true } });
      if (city.countryCode !== p.scope.countryCode) {
        results.push({ sample: s, error: 'SCOPE_NOT_ALLOWED' });
        continue;
      }
      const ctx = { ...p.scope.context, countryCode: city.countryCode, cityId: city.id, zoneId: p.scope.context.zoneId ?? zone.id, service: s.service };
      const route = s.fulfilmentMethod === 'PICKUP' ? null : await this.routing.route(s.pickup, s.dropoff, 'MOTO', { countryCode: city.countryCode, cityId: city.id });
      const [from, to] = await Promise.all([this.geo.neighbourhoodAt(s.pickup, city.id), this.geo.neighbourhoodAt(s.dropoff, city.id)]);
      const cell = from && to ? await this.matrix.lookup(city.id, s.service, from.id, to.id, at) : null;
      const run = async (candidates: CandidateChange[]): Promise<FeeResult | { error: string }> => {
        const prices = await this.pricing.resolveMany(ALL_KEYS, ctx, at, candidates);
        const currency = city.country.currency;
        if (!isCurrencyCode(currency)) return { error: 'CURRENCY_UNSUPPORTED' };
        try {
          return computeFees({
            currency,
            service: s.service,
            fulfilmentMethod: s.fulfilmentMethod ?? 'DELIVERY',
            isParcel: s.service === 'PARCEL',
            subtotalMinor: BigInt(s.subtotalMinor),
            distanceMeters: route?.distanceMeters ?? null,
            largestSize: 'SMALL',
            scheduled: false,
            tipMinor: 0n,
            parcel: null,
            paymentMethod: 'MTN_MOMO',
            cashRoundingStep: null,
            neighbourhoodPriceMinor: cell?.amountMinor ?? null,
            prices: Object.fromEntries([...prices.values()].map((r) => [r.key, r.value])),
            taxes: [],
          });
        } catch (e) {
          return { error: (e as { code?: string }).code ?? 'ERROR' };
        }
      };
      const present = (r: FeeResult | { error: string }) =>
        'error' in r
          ? r
          : {
              lines: r.lines.map((l) => ({ kind: l.kind, amount: money(l.amount.amountMinor, l.amount.currency), included: l.included })),
              total: money(r.total.amountMinor, r.total.currency),
              riderPay: r.partner.riderPay ? money(r.partner.riderPay.amountMinor, r.partner.riderPay.currency) : null,
              merchantCommission: r.partner.merchantCommission ? money(r.partner.merchantCommission.amountMinor, r.partner.merchantCommission.currency) : null,
            };
      results.push({
        sample: s,
        distanceMeters: route?.distanceMeters ?? null,
        routeFallback: route?.fallback ?? false,
        before: present(await run([])),
        after: present(await run([candidate])),
      });
    }
    return { affected: await this.affected(p.stream.scopeLevel, p.stream.scopeId, p.scope.countryCode), results };
  }

  /** How many active operating zones and stores fall under a price scope. */
  private async affected(level: string, id: string, countryCode: string) {
    const zoneWhere = { archivedAt: null, kind: 'OPERATING' as const };
    switch (level) {
      case 'COUNTRY':
        return {
          zones: await this.prisma.zone.count({ where: { ...zoneWhere, city: { countryCode } } }),
          stores: await this.prisma.store.count({ where: { archivedAt: null, merchant: { countryCode } } }),
        };
      case 'CITY':
        return { zones: await this.prisma.zone.count({ where: { ...zoneWhere, cityId: id } }), stores: await this.prisma.store.count({ where: { archivedAt: null, cityId: id } }) };
      case 'ZONE':
        return { zones: 1, stores: await this.prisma.store.count({ where: { archivedAt: null, zoneId: id } }) };
      case 'MERCHANT_TYPE':
        return { zones: 0, stores: await this.prisma.store.count({ where: { archivedAt: null, merchant: { countryCode, type: id.split(':')[1] as never } } }) };
      case 'MERCHANT':
        return { zones: 0, stores: await this.prisma.store.count({ where: { archivedAt: null, merchantId: id } }) };
      default:
        return { zones: 0, stores: 1 };
    }
  }
}
