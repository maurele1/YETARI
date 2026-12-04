import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { GeoRepository, type LatLng } from '../geo/geo.repository';
import { RedisService } from '../infra/redis.service';
import { RulesService } from '../rules/rules.service';
import { MAPS_PROVIDER, type MapsProvider, type RouteInfo, type RouteMode } from './maps.types';

const BPS = 10_000; // not-a-rule: basis points denominator
const KMH_TO_MPS = 3.6; // not-a-rule: unit conversion
const CACHE_PRECISION = 5; // not-a-rule: ~1 m coordinate rounding for cache keys
const FALLBACK_MODE: RouteMode = 'CAR';

export interface RouteScope {
  countryCode: string;
  cityId?: string | null;
}

/**
 * Road distance for quotes and dispatch (§12.2): checks the provider's coverage
 * for the vehicle mode (falls back to the car profile), caches frequent routes,
 * and when routing fails uses straight-line distance × the city's detour factor,
 * flagged on the quote.
 */
@Injectable()
export class RoutingService {
  private readonly log = new Logger(RoutingService.name);

  constructor(
    @Optional() @Inject(MAPS_PROVIDER) private readonly provider: MapsProvider | null,
    private readonly geo: GeoRepository,
    private readonly rules: RulesService,
    private readonly redis: RedisService,
  ) {}

  async route(origin: LatLng, destination: LatLng, mode: RouteMode, scope: RouteScope): Promise<RouteInfo> {
    const ctx = { countryCode: scope.countryCode, cityId: scope.cityId ?? undefined };
    if (!this.provider) return this.fallback(origin, destination, mode, ctx, 'NO_PROVIDER');
    const usedMode = this.provider.supports(scope.countryCode, mode) ? mode : FALLBACK_MODE;
    if (!this.provider.supports(scope.countryCode, usedMode)) return this.fallback(origin, destination, mode, ctx, 'MODE_NOT_COVERED');

    const key = cacheKey(this.provider.name, usedMode, origin, destination);
    const cached = await this.cacheGet(key);
    if (cached) return { ...cached, provider: this.provider.name, requestedMode: mode, usedMode, fallback: false, fallbackReason: null, cached: true };
    try {
      const r = await this.provider.route(origin, destination, usedMode);
      const ttl = (await this.rules.get('zones.routing.cacheTtl', { countryCode: scope.countryCode })).value as number;
      await this.cacheSet(key, r, ttl);
      return { ...r, provider: this.provider.name, requestedMode: mode, usedMode, fallback: false, fallbackReason: null, cached: false };
    } catch (e) {
      this.log.warn(`Routing failed (${this.provider.name}/${usedMode}): ${(e as Error).message}`);
      return this.fallback(origin, destination, mode, ctx, 'ROUTING_FAILED');
    }
  }

  private async fallback(origin: LatLng, destination: LatLng, mode: RouteMode, ctx: { countryCode: string; cityId?: string }, reason: NonNullable<RouteInfo['fallbackReason']>): Promise<RouteInfo> {
    const [straight, factor, speed] = await Promise.all([
      this.geo.distanceMeters(origin, destination),
      this.rules.get('zones.routing.detourFactorBps', ctx),
      this.rules.get('zones.routing.fallbackSpeedKmh', ctx),
    ]);
    const distanceMeters = Math.round((straight * (factor.value as number)) / BPS);
    const durationSeconds = Math.round(distanceMeters / ((speed.value as number) / KMH_TO_MPS));
    return {
      distanceMeters,
      durationSeconds,
      provider: this.provider?.name ?? 'none',
      requestedMode: mode,
      usedMode: mode,
      fallback: true,
      fallbackReason: reason,
      cached: false,
    };
  }

  private async cacheGet(key: string): Promise<{ distanceMeters: number; durationSeconds: number } | null> {
    try {
      if (!(await this.redis.ping())) return null;
      const raw = await this.redis.client.get(key);
      return raw ? (JSON.parse(raw) as { distanceMeters: number; durationSeconds: number }) : null;
    } catch {
      return null;
    }
  }

  private async cacheSet(key: string, r: { distanceMeters: number; durationSeconds: number }, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    try {
      await this.redis.client.set(key, JSON.stringify({ distanceMeters: r.distanceMeters, durationSeconds: r.durationSeconds }), 'EX', ttlSeconds);
    } catch {
      // The cache only saves cost; routing works without it.
    }
  }
}

function cacheKey(provider: string, mode: RouteMode, a: LatLng, b: LatLng): string {
  const p = (x: LatLng) => `${x.lat.toFixed(CACHE_PRECISION)},${x.lng.toFixed(CACHE_PRECISION)}`;
  return `route:v1:${provider}:${mode}:${p(a)}:${p(b)}`;
}
