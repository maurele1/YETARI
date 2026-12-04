import type { LatLng } from '../geo/geo.repository';

/** Vehicle profile for routing (§12.2). Two-wheeler routing is not available everywhere. */
export type RouteMode = 'MOTO' | 'CAR' | 'BICYCLE';

export interface ProviderRoute {
  distanceMeters: number;
  durationSeconds: number;
}

/**
 * Road routing behind one interface (§12.2, §16.22): Google Routes, Mapbox or
 * self-hosted OSRM/Valhalla, chosen per environment (per country later).
 */
export interface MapsProvider {
  readonly name: string;
  /** Whether this provider has verified coverage for a vehicle mode in a country. */
  supports(countryCode: string, mode: RouteMode): boolean;
  route(origin: LatLng, destination: LatLng, mode: RouteMode): Promise<ProviderRoute>;
  routeMatrix(origins: readonly LatLng[], destinations: readonly LatLng[], mode: RouteMode): Promise<ProviderRoute[][]>;
}

export const MAPS_PROVIDER = Symbol('MAPS_PROVIDER');

/** What a quote records about the distance it used (§12.2 "record which provider and mode"). */
export interface RouteInfo {
  distanceMeters: number;
  durationSeconds: number;
  provider: string;
  requestedMode: RouteMode;
  usedMode: RouteMode;
  /** true = straight line × detour factor, flagged on the quote. */
  fallback: boolean;
  fallbackReason: 'NO_PROVIDER' | 'MODE_NOT_COVERED' | 'ROUTING_FAILED' | null;
  cached: boolean;
}
