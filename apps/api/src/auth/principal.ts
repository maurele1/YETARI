import { forbidden } from '../common/errors';
import { WILDCARD } from './permissions';

export type StaffScopeType = 'PLATFORM' | 'COUNTRY' | 'CITY';

export interface StaffGrant {
  membershipId: string;
  roleKey: string;
  permissions: ReadonlySet<string>;
  scopeType: StaffScopeType;
  scopeId: string;
  /** Country of a CITY grant, so it never covers country-level records. */
  countryCode: string | null;
  moneyLimits: Record<string, Record<string, string>>;
}

export interface MembershipView {
  id: string;
  role: string;
  scopeType: string;
  scopeId: string;
  permissions: readonly string[];
  staffRoleKey: string | null;
  endsAt: Date | null;
}

/** The signed-in person for one request, rebuilt from the session on every call (instant revocation). */
export interface Principal {
  userId: string;
  sessionId: string;
  app: string;
  displayName: string | null;
  preferredLanguage: string;
  countryCode: string | null;
  memberships: readonly MembershipView[];
  staff: readonly StaffGrant[];
  /** Legal documents (kind@version) the person must accept before continuing. */
  legalPending: readonly string[];
  stepUpAt: Date | null;
  sessionCreatedAt: Date;
  sessionMethod: string;
  ip: string | null;
}

/** What a record belongs to. Both empty = platform-wide record. */
export interface TargetScope {
  countryCode?: string | null;
  cityId?: string | null;
}

export function grantCovers(g: StaffGrant, target: TargetScope): boolean {
  if (g.scopeType === 'PLATFORM') return true;
  if (g.scopeType === 'COUNTRY') return Boolean(target.countryCode) && target.countryCode === g.scopeId;
  return Boolean(target.cityId) && target.cityId === g.scopeId;
}

function grantHas(g: StaffGrant, permission: string): boolean {
  return g.permissions.has(WILDCARD) || g.permissions.has(permission);
}

/**
 * Server-side permission check (§2A.2, §10.1, §16.25). Without `target`, any
 * scope will do (used to show a screen); with it, the record's scope must be
 * inside one of the person's grants that holds the permission.
 */
export function can(p: Principal, permission: string, target?: TargetScope): boolean {
  return p.staff.some((g) => grantHas(g, permission) && (target === undefined || grantCovers(g, target)));
}

export function assertCan(p: Principal, permission: string, target?: TargetScope): void {
  if (can(p, permission, target)) return;
  if (target !== undefined && can(p, permission)) throw forbidden('OUT_OF_SCOPE', { permission });
  throw forbidden('FORBIDDEN', { permission });
}

/** Permissions the person holds somewhere (for menus); `*` expands in the caller. */
export function permissionsOf(p: Principal): string[] {
  return [...new Set(p.staff.flatMap((g) => [...g.permissions]))].sort();
}

export function isOwner(p: Principal): boolean {
  return p.staff.some((g) => g.scopeType === 'PLATFORM' && g.permissions.has(WILDCARD));
}

/**
 * Highest money limit for `kind` (e.g. "refunds") in `currency` across grants
 * covering the target (§16.25): 'UNLIMITED' for Owner, null when none is set
 * (the action then needs someone with a limit).
 */
export function moneyLimit(p: Principal, kind: string, currency: string, target: TargetScope): bigint | 'UNLIMITED' | null {
  let best: bigint | null = null;
  for (const g of p.staff) {
    if (!grantCovers(g, target)) continue;
    if (g.permissions.has(WILDCARD)) return 'UNLIMITED';
    const v = g.moneyLimits[kind]?.[currency];
    if (v !== undefined && (best === null || BigInt(v) > best)) best = BigInt(v);
  }
  return best;
}

/** Customers, riders, merchants: the member is the owner of the record (§10.1). */
export function hasMembership(p: Principal, role: string, scopeType?: string, scopeId?: string): boolean {
  return p.memberships.some(
    (m) => m.role === role && (scopeType === undefined || m.scopeType === scopeType) && (scopeId === undefined || m.scopeId === scopeId),
  );
}

/** Merchant staff may act on a store only with that store's membership and permission (§16.15). Used from step 1.5. */
export function canActOnStore(p: Principal, merchantId: string, storeId: string, permission: string): boolean {
  return p.memberships.some(
    (m) =>
      (m.role === 'MERCHANT_OWNER' && m.scopeType === 'MERCHANT' && m.scopeId === merchantId) ||
      (m.role === 'MERCHANT_STAFF' && m.scopeType === 'STORE' && m.scopeId === storeId && m.permissions.includes(permission)),
  );
}
