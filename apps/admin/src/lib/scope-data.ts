import { adminApi } from './api';
import type { Country } from './types';

export interface ZoneOption {
  id: string;
  nameFr: string;
  nameEn: string;
}

/** Countries (with cities) and, when a city is chosen, its zones — for the scope picker. */
export async function loadScopeOptions(
  city?: string,
): Promise<{ countries: Country[]; zones: ZoneOption[]; ok: boolean }> {
  const countries = await adminApi<Country[]>('/v1/admin/geo/countries');
  const zones = city
    ? await adminApi<ZoneOption[]>(`/v1/admin/geo/cities/${encodeURIComponent(city)}/zones`)
    : null;
  return {
    ok: countries.ok,
    countries: countries.ok ? countries.data : [],
    zones: zones?.ok ? zones.data : [],
  };
}
