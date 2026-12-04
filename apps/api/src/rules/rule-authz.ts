import type { TargetScope } from '../auth/principal';
import type { ScopeContext } from './scope.service';
import { ScopeService } from './scope.service';
import type { ScopeLevel } from './registry';

/** The record scope (country/city) of a rule scope, for permission checks. ZONE belongs to its city. */
export async function targetOfScope(scopes: ScopeService, level: ScopeLevel, id: string): Promise<TargetScope> {
  if (level === 'PLATFORM') return {};
  return targetOfContext(scopes, await scopes.contextFor(level, id));
}

export async function targetOfContext(scopes: ScopeService, ctx: ScopeContext): Promise<TargetScope> {
  if (!ctx.countryCode && !ctx.cityId && !ctx.zoneId) return {};
  const r = await scopes.resolve(ctx);
  return { countryCode: r.countryCode, cityId: r.chain.find((c) => c.level === 'CITY')?.id ?? null };
}

/** EDIT permission → APPROVE permission of the same module (second approval). */
export function approvePermission(editPermission: string): string {
  return editPermission.replace(/\.EDIT$/, '.APPROVE');
}
