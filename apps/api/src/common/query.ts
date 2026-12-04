import { BadRequestException } from '@nestjs/common';
import type { ScopeContext } from '../rules/scope.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO2 = /^[A-Z]{2}$/;

/** Parses ?country=CM&city=<uuid>&zone=<uuid> into a scope context. */
export function scopeFromQuery(q: { country?: string; city?: string; zone?: string }): ScopeContext {
  const ctx: ScopeContext = {};
  if (q.country) {
    if (!ISO2.test(q.country)) throw new BadRequestException('country must be an ISO 3166-1 alpha-2 code');
    ctx.countryCode = q.country;
  }
  if (q.city) {
    if (!UUID.test(q.city)) throw new BadRequestException('city must be a UUID');
    ctx.cityId = q.city;
  }
  if (q.zone) {
    if (!UUID.test(q.zone)) throw new BadRequestException('zone must be a UUID');
    ctx.zoneId = q.zone;
  }
  return ctx;
}

export function parseAt(at?: string): Date {
  if (!at) return new Date();
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) throw new BadRequestException('at must be an ISO date');
  return d;
}
