import type { ScopeLevel } from './types';

export interface ScopeParams {
  country?: string;
  city?: string;
  zone?: string;
}

/** The scope a page is looking at, from ?country=&city=&zone= (most specific wins). */
export function scopeOf(p: ScopeParams): { level: ScopeLevel; id: string; query: string } {
  const q = new URLSearchParams();
  if (p.country) q.set('country', p.country);
  if (p.city) q.set('city', p.city);
  if (p.zone) q.set('zone', p.zone);
  const query = q.toString();
  if (p.zone) return { level: 'ZONE', id: p.zone, query };
  if (p.city) return { level: 'CITY', id: p.city, query };
  if (p.country) return { level: 'COUNTRY', id: p.country, query };
  return { level: 'PLATFORM', id: '*', query };
}
