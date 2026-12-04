import type { LatLng } from '../geo/geo.repository';
import type { MapsProvider, ProviderRoute, RouteMode } from './maps.types';

const EARTH_RADIUS_M = 6_371_000;
/** Deterministic test road network: roads are 25 % longer than the straight line. */
const MOCK_ROAD_FACTOR = 1.25;
const MOCK_SPEED_MPS: Record<RouteMode, number> = { MOTO: 7, CAR: 6, BICYCLE: 4 };

export function haversineMeters(a: LatLng, b: LatLng): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Development/test provider (refused in production by the env check). Covers CAR and MOTO everywhere. */
export class MockMapsProvider implements MapsProvider {
  readonly name = 'mock';

  supports(_countryCode: string, mode: RouteMode): boolean {
    return mode === 'CAR' || mode === 'MOTO';
  }

  async route(origin: LatLng, destination: LatLng, mode: RouteMode): Promise<ProviderRoute> {
    const distanceMeters = Math.round(haversineMeters(origin, destination) * MOCK_ROAD_FACTOR);
    return { distanceMeters, durationSeconds: Math.round(distanceMeters / MOCK_SPEED_MPS[mode]) };
  }

  async routeMatrix(origins: readonly LatLng[], destinations: readonly LatLng[], mode: RouteMode): Promise<ProviderRoute[][]> {
    return Promise.all(origins.map((o) => Promise.all(destinations.map((d) => this.route(o, d, mode)))));
  }
}
