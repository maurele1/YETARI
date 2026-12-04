import { describe, expect, it } from 'vitest';
import type { GeoRepository } from '../../src/geo/geo.repository';
import type { RedisService } from '../../src/infra/redis.service';
import type { MapsProvider } from '../../src/maps/maps.types';
import { RoutingService } from '../../src/maps/routing.service';
import type { RulesService } from '../../src/rules/rules.service';

/** §12.2: coverage check per mode, car fallback, straight line × detour factor when routing fails. */
const RULES: Record<string, number> = { 'zones.routing.detourFactorBps': 13_000, 'zones.routing.fallbackSpeedKmh': 20, 'zones.routing.cacheTtl': 0 };
const rules = { get: async (key: string) => ({ value: RULES[key] }) } as unknown as RulesService;
const geo = { distanceMeters: async () => 1000 } as unknown as GeoRepository;
const redis = { ping: async () => false, client: {} } as unknown as RedisService;
const A = { lat: 4.05, lng: 9.7 };
const B = { lat: 4.06, lng: 9.71 };

function provider(opts: { modes: string[]; fail?: boolean }): MapsProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    name: 'fake',
    calls,
    supports: (_c, mode) => opts.modes.includes(mode),
    route: async (_a, _b, mode) => {
      calls.push(mode);
      if (opts.fail) throw new Error('down');
      return { distanceMeters: 1500, durationSeconds: 300 };
    },
    routeMatrix: async () => [],
  };
}

describe('RoutingService', () => {
  it('uses the provider for a covered mode', async () => {
    const p = provider({ modes: ['MOTO', 'CAR'] });
    const r = await new RoutingService(p, geo, rules, redis).route(A, B, 'MOTO', { countryCode: 'CM' });
    expect(r).toMatchObject({ distanceMeters: 1500, usedMode: 'MOTO', fallback: false, provider: 'fake' });
  });

  it('falls back to the car profile when two-wheeler routing is not covered', async () => {
    const p = provider({ modes: ['CAR'] });
    const r = await new RoutingService(p, geo, rules, redis).route(A, B, 'MOTO', { countryCode: 'CM' });
    expect(r).toMatchObject({ requestedMode: 'MOTO', usedMode: 'CAR', fallback: false });
    expect(p.calls).toEqual(['CAR']);
  });

  it('uses straight line × detour factor, flagged, when routing fails or no provider is set', async () => {
    const failing = await new RoutingService(provider({ modes: ['CAR'], fail: true }), geo, rules, redis).route(A, B, 'MOTO', { countryCode: 'CM' });
    expect(failing).toMatchObject({ distanceMeters: 1300, durationSeconds: 234, fallback: true, fallbackReason: 'ROUTING_FAILED' });
    const none = await new RoutingService(null, geo, rules, redis).route(A, B, 'CAR', { countryCode: 'CM' });
    expect(none).toMatchObject({ distanceMeters: 1300, fallback: true, fallbackReason: 'NO_PROVIDER', provider: 'none' });
    const uncovered = await new RoutingService(provider({ modes: [] }), geo, rules, redis).route(A, B, 'MOTO', { countryCode: 'CM' });
    expect(uncovered.fallbackReason).toBe('MODE_NOT_COVERED');
  });
});
