import { Injectable } from '@nestjs/common';
import { forbidden, unauthorized } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';
import { CryptoService } from './crypto';
import { LegalService } from './legal.service';
import type { MembershipView, Principal, StaffGrant, StaffScopeType } from './principal';
import { SessionEvents } from './session-events';

const SECOND_MS = 1000; // not-a-rule: unit conversion
const USER_AGENT_MAX = 200; // not-a-rule: storage bound for the user-agent string
const TOUCH_EVERY_MS = 60_000; // not-a-rule: write lastUsedAt at most once a minute

export const ADMIN_APP = 'admin';
export const APPS = ['customer', 'rider', 'driver', 'partner', 'admin'] as const;
export type AppName = (typeof APPS)[number];

export interface NewSession {
  userId: string;
  countryCode: string | null;
  app: AppName;
  deviceId: string;
  deviceName?: string | null;
  method: string;
  mfaVerified: boolean;
  ip: string | null;
  userAgent: string | null;
}

export interface Tokens {
  sessionId: string;
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
}

type MembershipRow = {
  id: string;
  role: string;
  scopeType: string;
  scopeId: string;
  permissions: string[];
  status: string;
  endsAt: Date | null;
  staffRole: { key: string; permissions: string[]; moneyLimits: unknown; archivedAt: Date | null } | null;
};

/** Memberships in force now: active and not past their end date (§16.25 end dates expire on time). */
export function liveMemberships<T extends { status: string; endsAt: Date | null }>(rows: T[], now = new Date()): T[] {
  return rows.filter((m) => m.status === 'ACTIVE' && (!m.endsAt || m.endsAt.getTime() > now.getTime()));
}

/**
 * Sessions with opaque tokens (only HMACs stored). Every request re-reads the
 * session, user and memberships, so suspension, removal, end dates and
 * "log out everywhere" take effect on the very next call.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly rules: RulesService,
    private readonly legal: LegalService,
    private readonly events: SessionEvents,
  ) {}

  private async ttl(key: string, countryCode: string | null): Promise<number> {
    return (await this.rules.get(key, countryCode ? { countryCode } : {})).value as number;
  }

  private async lifetimes(app: string, countryCode: string | null) {
    const [access, refresh] = await Promise.all([
      this.ttl('security.session.accessTtl', null),
      app === ADMIN_APP ? this.ttl('security.session.staffRefreshTtl', null) : this.ttl('security.session.refreshTtl', countryCode),
    ]);
    return { access, refresh };
  }

  async create(s: NewSession): Promise<Tokens> {
    const { access, refresh } = await this.lifetimes(s.app, s.countryCode);
    const accessToken = this.crypto.randomToken();
    const refreshToken = this.crypto.randomToken();
    const now = Date.now();
    const row = await this.prisma.session.create({
      data: {
        userId: s.userId,
        app: s.app,
        deviceId: s.deviceId,
        deviceName: s.deviceName ?? null,
        method: s.method,
        mfaVerifiedAt: s.mfaVerified ? new Date(now) : null,
        accessTokenHash: this.crypto.hmac('access', accessToken),
        accessExpiresAt: new Date(now + access * SECOND_MS),
        refreshTokenHash: this.crypto.hmac('refresh', refreshToken),
        refreshExpiresAt: new Date(now + refresh * SECOND_MS),
        ip: s.ip,
        userAgent: s.userAgent?.slice(0, USER_AGENT_MAX) ?? null,
      },
    });
    return {
      sessionId: row.id,
      accessToken,
      accessExpiresAt: row.accessExpiresAt.toISOString(),
      refreshToken,
      refreshExpiresAt: row.refreshExpiresAt.toISOString(),
    };
  }

  /**
   * Rotates both tokens. Reusing an old refresh token (stolen copy) revokes
   * the whole session. Staff sessions have an absolute lifetime: refresh does
   * not extend it, so two-step verification is repeated regularly.
   */
  async refresh(refreshToken: string): Promise<Tokens> {
    const hash = this.crypto.hmac('refresh', refreshToken);
    const s = await this.prisma.session.findUnique({ where: { refreshTokenHash: hash }, include: { user: true } });
    if (!s) {
      const reused = await this.prisma.session.findFirst({ where: { previousRefreshHash: hash, revokedAt: null } });
      if (reused) await this.revoke([reused.id], 'refresh-token-reuse');
      throw unauthorized('SESSION_EXPIRED');
    }
    if (s.revokedAt || s.refreshExpiresAt.getTime() <= Date.now()) throw unauthorized('SESSION_EXPIRED');
    if (s.user.status !== 'ACTIVE') throw unauthorized('ACCOUNT_SUSPENDED');
    const { access, refresh } = await this.lifetimes(s.app, s.user.countryCode);
    const accessToken = this.crypto.randomToken();
    const newRefresh = this.crypto.randomToken();
    const now = Date.now();
    const refreshExpiresAt = s.app === ADMIN_APP ? s.refreshExpiresAt : new Date(now + refresh * SECOND_MS);
    const updated = await this.prisma.session.updateMany({
      where: { id: s.id, refreshTokenHash: hash, revokedAt: null },
      data: {
        accessTokenHash: this.crypto.hmac('access', accessToken),
        accessExpiresAt: new Date(Math.min(now + access * SECOND_MS, refreshExpiresAt.getTime())),
        previousRefreshHash: hash,
        refreshTokenHash: this.crypto.hmac('refresh', newRefresh),
        refreshExpiresAt,
        lastUsedAt: new Date(now),
      },
    });
    if (updated.count === 0) throw unauthorized('SESSION_EXPIRED');
    return {
      sessionId: s.id,
      accessToken,
      accessExpiresAt: new Date(Math.min(now + access * SECOND_MS, refreshExpiresAt.getTime())).toISOString(),
      refreshToken: newRefresh,
      refreshExpiresAt: refreshExpiresAt.toISOString(),
    };
  }

  async revoke(sessionIds: string[], reason: string): Promise<number> {
    if (sessionIds.length === 0) return 0;
    const r = await this.prisma.session.updateMany({
      where: { id: { in: sessionIds }, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    await this.events.publishRevoked(sessionIds);
    return r.count;
  }

  /** "Log out everywhere", suspension and removal (§16.25): every device at once. */
  async revokeAllForUser(userId: string, reason: string, opts: { exceptSessionId?: string; appOnly?: string } = {}): Promise<number> {
    const live = await this.prisma.session.findMany({
      where: {
        userId,
        revokedAt: null,
        ...(opts.exceptSessionId ? { id: { not: opts.exceptSessionId } } : {}),
        ...(opts.appOnly ? { app: opts.appOnly } : {}),
      },
      select: { id: true },
    });
    return this.revoke(
      live.map((s) => s.id),
      reason,
    );
  }

  async markStepUp(sessionId: string): Promise<void> {
    await this.prisma.session.update({ where: { id: sessionId }, data: { stepUpAt: new Date() } });
  }

  /** Builds the principal for a bearer token, or throws 401/403. */
  async authenticate(accessToken: string, ip: string | null): Promise<Principal> {
    const s = await this.prisma.session.findUnique({
      where: { accessTokenHash: this.crypto.hmac('access', accessToken) },
      include: {
        user: { include: { memberships: { include: { staffRole: { select: { key: true, permissions: true, moneyLimits: true, archivedAt: true } } } } } },
      },
    });
    const now = new Date();
    if (!s || s.revokedAt || s.accessExpiresAt.getTime() <= now.getTime()) throw unauthorized('SESSION_EXPIRED');
    if (s.user.status !== 'ACTIVE') throw unauthorized('ACCOUNT_SUSPENDED');

    const rows = liveMemberships(s.user.memberships as MembershipRow[], now);
    const staffRows = rows.filter((m) => m.role === 'STAFF' && m.staffRole && !m.staffRole.archivedAt);
    if (s.app === ADMIN_APP && (staffRows.length === 0 || !s.mfaVerifiedAt)) throw forbidden('NOT_STAFF');

    const cityIds = staffRows.filter((m) => m.scopeType === 'CITY').map((m) => m.scopeId);
    const cities = cityIds.length
      ? await this.prisma.city.findMany({ where: { id: { in: cityIds } }, select: { id: true, countryCode: true } })
      : [];
    // Staff permissions apply only in the admin app session (with two-step verification).
    const staff: StaffGrant[] =
      s.app === ADMIN_APP
        ? staffRows.map((m) => ({
            membershipId: m.id,
            roleKey: m.staffRole!.key,
            permissions: new Set(m.staffRole!.permissions),
            scopeType: m.scopeType as StaffScopeType,
            scopeId: m.scopeId,
            countryCode: m.scopeType === 'COUNTRY' ? m.scopeId : (cities.find((c) => c.id === m.scopeId)?.countryCode ?? null),
            moneyLimits: (m.staffRole!.moneyLimits ?? {}) as StaffGrant['moneyLimits'],
          }))
        : [];
    const memberships: MembershipView[] = rows.map((m) => ({
      id: m.id,
      role: m.role,
      scopeType: m.scopeType,
      scopeId: m.scopeId,
      permissions: m.permissions,
      staffRoleKey: m.staffRole?.key ?? null,
      endsAt: m.endsAt,
    }));

    if (now.getTime() - s.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
      await this.prisma.session.update({ where: { id: s.id }, data: { lastUsedAt: now, ip } });
    }

    return {
      userId: s.userId,
      sessionId: s.id,
      app: s.app,
      displayName: s.user.displayName,
      preferredLanguage: s.user.preferredLanguage,
      countryCode: s.user.countryCode,
      memberships,
      staff,
      legalPending: await this.legal.pending(s.userId, s.app === ADMIN_APP),
      stepUpAt: s.stepUpAt,
      sessionCreatedAt: s.createdAt,
      sessionMethod: s.method,
      ip,
    };
  }
}
