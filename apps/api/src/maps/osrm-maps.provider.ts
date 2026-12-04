import type { LatLng } from '../geo/geo.repository';
import type { MapsProvider, ProviderRoute, RouteMode } from './maps.types';

const TIMEOUT_MS = 4000;
const PROFILE: Record<RouteMode, string> = { CAR: 'driving', MOTO: 'moto', BICYCLE: 'cycling' };

interface OsrmRouteResponse {
  code: string;
  routes?: Array<{ distance: number; duration: number }>;
}
interface OsrmTableResponse {
  code: string;
  distances?: Array<Array<number | null>>;
  durations?: Array<Array<number | null>>;
}

/**
 * Self-hosted OpenStreetMap routing (OSRM HTTP API). Only the profiles listed
 * in MAPS_OSRM_MODES are considered covered (verify local coverage first, §12.2).
 */
export class OsrmMapsProvider implements MapsProvider {
  readonly name = 'osrm';

  constructor(
    private readonly baseUrl: string,
    private readonly modes: readonly RouteMode[],
  ) {}

  supports(_countryCode: string, mode: RouteMode): boolean {
    return this.modes.includes(mode);
  }

  private async get<T>(path: string): Promise<T> {
    const res = await fetch(new URL(path, this.baseUrl), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  async route(origin: LatLng, destination: LatLng, mode: RouteMode): Promise<ProviderRoute> {
    const coords = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;
    const body = await this.get<OsrmRouteResponse>(`/route/v1/${PROFILE[mode]}/${coords}?overview=false`);
    const r = body.routes?.[0];
    if (body.code !== 'Ok' || !r) throw new Error(`OSRM ${body.code}`);
    return { distanceMeters: Math.round(r.distance), durationSeconds: Math.round(r.duration) };
  }

  async routeMatrix(origins: readonly LatLng[], destinations: readonly LatLng[], mode: RouteMode): Promise<ProviderRoute[][]> {
    const all = [...origins, ...destinations].map((p) => `${p.lng},${p.lat}`).join(';');
    const src = origins.map((_, i) => i).join(';');
    const dst = destinations.map((_, i) => i + origins.length).join(';');
    const body = await this.get<OsrmTableResponse>(`/table/v1/${PROFILE[mode]}/${all}?sources=${src}&destinations=${dst}&annotations=distance,duration`);
    if (body.code !== 'Ok' || !body.distances || !body.durations) throw new Error(`OSRM ${body.code}`);
    return body.distances.map((row, i) =>
      row.map((d, j) => {
        const t = body.durations?.[i]?.[j];
        if (d === null || t === null || t === undefined) throw new Error('OSRM table has no route');
        return { distanceMeters: Math.round(d), durationSeconds: Math.round(t) };
      }),
    );
  }
}
