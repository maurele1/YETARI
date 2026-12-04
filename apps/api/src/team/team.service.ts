import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../auth/crypto';
import { normaliseEmail, normalisePhone } from '../auth/identity';
import { LegalService, type LegalAcceptanceInput } from '../auth/legal.service';
import { OtpService } from '../auth/otp.service';
import { OWNER_ROLE_KEY, WILDCARD, isKnownPermission } from '../auth/permissions';
import { assertCan, can, isOwner, type Principal, type TargetScope } from '../auth/principal';
import { ADMIN_APP, liveMemberships, SessionService } from '../auth/session.service';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import type { Prisma } from '../generated/prisma/client';
import { SERVER_ENV } from '../infra/tokens';
import { MessagingService } from '../messaging/messaging.service';
import { mask } from '../messaging/mock-outbox';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';

const SECOND_MS = 1000; // not-a-rule: unit conversion
const DAY_MS = 86_400_000; // not-a-rule: unit conversion
const SWEEP_EVERY_MS = 60_000; // not-a-rule: how often ended access is closed (the guard already refuses it on time)
const ENROLL_WINDOW_MS = 15 * 60_000; // not-a-rule: time to scan the QR code and type the first authenticator code
const RECENT_ACTIONS = 20; // not-a-rule: page size on the member profile

export interface Grant {
  staffRoleId: string;
  scopeType: 'PLATFORM' | 'COUNTRY' | 'CITY';
  scopeId: string;
}

type Tx = Prisma.TransactionClient;
type Actor = Pick<Principal, 'userId' | 'ip'> & Partial<Principal>;

/**
 * Team access management (§16.25): positions, custom roles, scopes, invites
 * with mandatory two-step verification, end dates, suspend/remove with
 * instant logout, last-Owner protection, Owner confirmation for sensitive
 * positions, separation of duties and the access review. Everything audited.
 */
@Injectable()
export class TeamService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private readonly logger = new Logger('TeamService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    private readonly sessions: SessionService,
    private readonly otp: OtpService,
    private readonly legal: LegalService,
    private readonly messaging: MessagingService,
    private readonly rules: RulesService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.expireEndedAccess().catch((e) => this.logger.warn(String(e))), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ───────── Positions and custom roles ─────────

  listRoles() {
    return this.prisma.staffRole.findMany({ where: { archivedAt: null }, orderBy: [{ isTemplate: 'desc' }, { nameEn: 'asc' }] });
  }

  async saveRole(
    input: { id?: string; key?: string; nameFr: string; nameEn: string; permissions: string[]; moneyLimits?: Record<string, Record<string, string>>; requiresOwnerConfirmation?: boolean },
    actor: Actor & Principal,
    reason: string,
  ) {
    assertCan(actor, 'team.EDIT', {});
    if (input.permissions.includes(WILDCARD) || !input.permissions.every(isKnownPermission)) throw badRequest('VALIDATION', { fields: ['permissions'] });
    for (const limits of Object.values(input.moneyLimits ?? {})) {
      for (const v of Object.values(limits)) if (!/^\d+$/.test(v)) throw badRequest('VALIDATION', { fields: ['moneyLimits'] });
    }
    return this.prisma.$transaction(async (tx) => {
      const before = input.id ? await tx.staffRole.findUnique({ where: { id: input.id } }) : null;
      if (input.id && !before) throw notFound();
      if (before?.key === OWNER_ROLE_KEY) throw forbidden('LAST_OWNER');
      const data = {
        nameFr: input.nameFr,
        nameEn: input.nameEn,
        permissions: [...new Set(input.permissions)].sort(),
        moneyLimits: input.moneyLimits ?? {},
        requiresOwnerConfirmation: input.requiresOwnerConfirmation ?? before?.requiresOwnerConfirmation ?? false,
      };
      const role = before
        ? await tx.staffRole.update({ where: { id: before.id }, data })
        : await tx.staffRole.create({ data: { ...data, key: input.key ?? `custom-${Date.now()}`, isTemplate: false, createdBy: actor.userId } });
      await this.audit.record(
        { actorId: actor.userId, action: before ? 'team.role.update' : 'team.role.create', targetType: 'staffRole', targetId: role.key, before, after: role, reason, ip: actor.ip },
        tx,
      );
      return role;
    });
  }

  // ───────── Scope helpers ─────────

  /** Readable name of a grant's scope (country or city), for invitations and the Team page. */
  async scopeName(g: Pick<Grant, 'scopeType' | 'scopeId'>): Promise<{ fr: string; en: string } | null> {
    if (g.scopeType === 'COUNTRY') {
      const c = await this.prisma.country.findUnique({ where: { code: g.scopeId } });
      return c ? { fr: c.nameFr, en: c.nameEn } : null;
    }
    if (g.scopeType === 'CITY' && /^[0-9a-f-]{36}$/i.test(g.scopeId)) {
      const c = await this.prisma.city.findUnique({ where: { id: g.scopeId } });
      return c ? { fr: c.nameFr, en: c.nameEn } : null;
    }
    return null;
  }

  private async targetOf(g: Pick<Grant, 'scopeType' | 'scopeId'>, tx: Tx | PrismaService = this.prisma): Promise<TargetScope> {
    if (g.scopeType === 'PLATFORM') return {};
    if (g.scopeType === 'COUNTRY') {
      const c = await tx.country.findUnique({ where: { code: g.scopeId } });
      if (!c) throw badRequest('VALIDATION', { fields: ['scopeId'] });
      return { countryCode: c.code };
    }
    const city = await tx.city.findUnique({ where: { id: g.scopeId } });
    if (!city) throw badRequest('VALIDATION', { fields: ['scopeId'] });
    return { countryCode: city.countryCode, cityId: city.id };
  }

  /**
   * The actor may grant a position in a scope only if they manage team access
   * there and already hold every permission of that position there (no one can
   * hand out more than they have). Sensitive positions need an Owner.
   */
  private async checkGrants(grants: Grant[], actor: Principal, tx: Tx | PrismaService = this.prisma) {
    if (grants.length === 0) throw badRequest('VALIDATION', { fields: ['grants'] });
    let sensitive = false;
    let ownerGrant = false;
    const roles = await tx.staffRole.findMany({ where: { id: { in: grants.map((g) => g.staffRoleId) }, archivedAt: null } });
    for (const g of grants) {
      const role = roles.find((r) => r.id === g.staffRoleId);
      if (!role) throw badRequest('VALIDATION', { fields: ['staffRoleId'] });
      if (role.key === OWNER_ROLE_KEY && g.scopeType !== 'PLATFORM') throw badRequest('VALIDATION', { fields: ['scopeType'] });
      const target = await this.targetOf(g, tx);
      assertCan(actor, 'team.EDIT', target);
      if (!isOwner(actor)) {
        for (const perm of role.permissions) if (perm === WILDCARD || !can(actor, perm, target)) throw forbidden('FORBIDDEN', { permission: perm });
      }
      if (role.requiresOwnerConfirmation) sensitive = true;
      if (role.key === OWNER_ROLE_KEY) ownerGrant = true;
    }
    if (sensitive && !isOwner(actor)) throw forbidden('OWNER_CONFIRMATION_REQUIRED');
    return { roles, sensitive, ownerGrant };
  }

  private async ownerIds(tx: Tx | PrismaService = this.prisma): Promise<string[]> {
    const rows = await tx.membership.findMany({
      where: { role: 'STAFF', scopeType: 'PLATFORM', status: 'ACTIVE', staffRole: { key: OWNER_ROLE_KEY }, user: { status: 'ACTIVE' } },
      select: { userId: true, status: true, endsAt: true },
    });
    return [...new Set(liveMemberships(rows).map((r) => r.userId))];
  }

  /** Sensitive positions need a second Owner when more than one Owner exists (§16.25). */
  private async needsSecondOwner(actorId: string, tx: Tx | PrismaService = this.prisma): Promise<boolean> {
    return (await this.ownerIds(tx)).filter((id) => id !== actorId).length > 0;
  }

  // ───────── Invitations ─────────

  async invite(
    input: { displayName: string; phone?: string; email?: string; country?: string; language?: string; grants: Grant[]; accessEndsAt?: Date | null; reason: string },
    actor: Principal,
  ) {
    if (!input.phone && !input.email) throw badRequest('VALIDATION', { fields: ['phone', 'email'] });
    const phoneE164 = input.phone ? normalisePhone(input.phone, await this.countryRules(input.country)) : null;
    const email = input.email ? normaliseEmail(input.email) : null;
    const { sensitive } = await this.checkGrants(input.grants, actor);
    const awaiting = sensitive && (await this.needsSecondOwner(actor.userId));
    const token = this.crypto.randomToken();
    const validity = (await this.rules.get('security.team.inviteValidity')).value as number;
    const invite = await this.prisma.$transaction(async (tx) => {
      const row = await tx.staffInvite.create({
        data: {
          tokenHash: this.crypto.hmac('invite', token),
          displayName: input.displayName,
          phoneE164,
          email,
          language: input.language ?? 'fr',
          grants: input.grants as unknown as Prisma.InputJsonValue,
          accessEndsAt: input.accessEndsAt ?? null,
          status: awaiting ? 'AWAITING_OWNER_CONFIRMATION' : 'SENT',
          invitedBy: actor.userId,
          reason: input.reason,
          expiresAt: new Date(Date.now() + validity * SECOND_MS),
        },
      });
      await this.audit.record(
        { actorId: actor.userId, action: 'team.invite', targetType: 'staffInvite', targetId: row.id, after: { displayName: row.displayName, grants: input.grants, accessEndsAt: row.accessEndsAt, status: row.status }, reason: input.reason, ip: actor.ip },
        tx,
      );
      return row;
    });
    if (!awaiting) await this.sendInvite(invite.id, token, actor);
    return this.inviteView(invite);
  }

  private async countryRules(code?: string) {
    const c = await this.prisma.country.findUnique({ where: { code: code ?? 'CM' } });
    if (!c) throw badRequest('VALIDATION', { fields: ['country'] });
    return c;
  }

  private async sendInvite(inviteId: string, token: string, actor: Pick<Principal, 'userId'>) {
    const invite = await this.prisma.staffInvite.findUniqueOrThrow({ where: { id: inviteId } });
    const inviter = await this.prisma.user.findUnique({ where: { id: actor.userId } });
    const link = `${this.env.ADMIN_PUBLIC_URL.replace(/\/$/, '')}/invite/${token}`;
    const date = invite.expiresAt.toISOString().slice(0, 10); // not-a-rule: YYYY-MM-DD
    const params = { name: invite.displayName, inviter: inviter?.displayName ?? 'Yetari', link, date };
    if (invite.email) {
      await this.messaging.send('EMAIL', invite.email, { text: 'email.staffInvite.body', subject: 'email.staffInvite.subject' }, params, invite.language);
    } else if (invite.phoneE164) {
      await this.messaging.send('SMS', invite.phoneE164, { text: 'sms.staffInvite' }, params, invite.language);
    }
  }

  async confirmInvite(id: string, actor: Principal, reason: string) {
    if (!isOwner(actor)) throw forbidden('OWNER_CONFIRMATION_REQUIRED');
    const invite = await this.prisma.staffInvite.findUnique({ where: { id } });
    if (!invite || invite.status !== 'AWAITING_OWNER_CONFIRMATION') throw notFound();
    if (invite.invitedBy === actor.userId) throw forbidden('SELF_APPROVAL');
    const token = this.crypto.randomToken();
    const validity = (await this.rules.get('security.team.inviteValidity')).value as number;
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.staffInvite.update({
        where: { id },
        data: { status: 'SENT', confirmedBy: actor.userId, tokenHash: this.crypto.hmac('invite', token), expiresAt: new Date(Date.now() + validity * SECOND_MS) },
      });
      await this.audit.record({ actorId: actor.userId, action: 'team.invite.confirm', targetType: 'staffInvite', targetId: id, reason, ip: actor.ip }, tx);
      return row;
    });
    await this.sendInvite(id, token, { userId: invite.invitedBy });
    return this.inviteView(updated);
  }

  async revokeInvite(id: string, actor: Principal, reason: string) {
    const invite = await this.prisma.staffInvite.findUnique({ where: { id } });
    if (!invite || !['SENT', 'AWAITING_OWNER_CONFIRMATION'].includes(invite.status)) throw notFound();
    await this.checkVisible(invite.grants as unknown as Grant[], actor);
    await this.prisma.$transaction(async (tx) => {
      await tx.staffInvite.update({ where: { id }, data: { status: 'REVOKED' } });
      await this.audit.record({ actorId: actor.userId, action: 'team.invite.revoke', targetType: 'staffInvite', targetId: id, reason, ip: actor.ip }, tx);
    });
    return { ok: true };
  }

  async listInvites(actor: Principal) {
    const rows = await this.prisma.staffInvite.findMany({ where: { status: { in: ['SENT', 'AWAITING_OWNER_CONFIRMATION'] } }, orderBy: { createdAt: 'desc' } });
    const visible = [];
    for (const r of rows) if (await this.isVisible(r.grants as unknown as Grant[], actor)) visible.push(this.inviteView(r));
    return visible;
  }

  private inviteView(r: { id: string; displayName: string; phoneE164: string | null; email: string | null; grants: unknown; accessEndsAt: Date | null; status: string; invitedBy: string; expiresAt: Date; createdAt: Date }) {
    return {
      id: r.id,
      displayName: r.displayName,
      destination: mask(r.email ?? r.phoneE164 ?? ''),
      grants: r.grants as Grant[],
      accessEndsAt: r.accessEndsAt,
      status: r.status,
      invitedBy: r.invitedBy,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
    };
  }

  private async findLiveInvite(token: string) {
    const invite = await this.prisma.staffInvite.findUnique({ where: { tokenHash: this.crypto.hmac('invite', token) } });
    if (!invite || invite.status !== 'SENT' || invite.expiresAt.getTime() <= Date.now()) throw badRequest('INVITE_INVALID');
    return invite;
  }

  /** Public: what the invitation grants (no personal data beyond a masked destination). */
  async describeInvite(token: string) {
    const invite = await this.findLiveInvite(token);
    const grants = invite.grants as unknown as Grant[];
    const roles = await this.prisma.staffRole.findMany({ where: { id: { in: grants.map((g) => g.staffRoleId) } } });
    return {
      displayName: invite.displayName,
      destination: mask(invite.email ?? invite.phoneE164 ?? ''),
      channel: invite.email ? 'EMAIL' : 'SMS',
      language: invite.language,
      positions: await Promise.all(
        grants.map(async (g) => {
          const r = roles.find((x) => x.id === g.staffRoleId);
          return { nameFr: r?.nameFr ?? '', nameEn: r?.nameEn ?? '', scopeType: g.scopeType, scopeId: g.scopeId, scope: await this.scopeName(g) };
        }),
      ),
      accessEndsAt: invite.accessEndsAt,
      expiresAt: invite.expiresAt,
      legal: (await this.legal.currentTexts(this.legal.requiredKinds(true))).map((d) => ({ kind: d.kind, version: d.version, titleFr: d.titleFr, titleEn: d.titleEn, bodyFr: d.bodyFr, bodyEn: d.bodyEn })),
    };
  }

  /** Step 1: a code to the invited phone/e-mail proves the person controls it. */
  async startInvite(token: string, ip: string | null) {
    const invite = await this.findLiveInvite(token);
    return this.otp.request({
      channel: invite.email ? 'EMAIL' : 'SMS',
      destination: (invite.email ?? invite.phoneE164)!,
      purpose: 'STAFF_INVITE',
      app: ADMIN_APP,
      countryCode: null,
      ip,
      language: invite.language,
    });
  }

  /** Step 2: code checked; the person gets an authenticator secret to scan (mandatory two-step verification). */
  async verifyInvite(token: string, challengeId: string, code: string) {
    const invite = await this.findLiveInvite(token);
    const ch = await this.otp.verify(challengeId, code, { consume: true, purpose: 'STAFF_INVITE' });
    if (ch.destination !== (invite.email ?? invite.phoneE164)) throw badRequest('OTP_INVALID');
    let user = invite.email
      ? await this.prisma.user.findUnique({ where: { email: invite.email } })
      : await this.prisma.user.findUnique({ where: { phoneE164: invite.phoneE164! } });
    if (user && user.status !== 'ACTIVE') throw forbidden('ACCOUNT_SUSPENDED');
    if (!user) {
      user = await this.prisma.user.create({
        data: { phoneE164: invite.phoneE164, email: invite.email, displayName: invite.displayName, preferredLanguage: invite.language, countryCode: await this.inviteCountry(invite.grants as unknown as Grant[]) },
      });
    }
    let secret: string | null = null;
    if (!user.totpEnabledAt) {
      secret = this.crypto.newTotpSecret();
      await this.prisma.user.update({ where: { id: user.id }, data: { totpSecretEnc: this.crypto.encrypt(secret), totpLastStep: null } });
    }
    const enrollmentToken = this.crypto.randomToken();
    await this.prisma.mfaChallenge.create({
      data: { tokenHash: this.crypto.hmac('mfa', enrollmentToken), userId: user.id, app: ADMIN_APP, deviceId: '', method: `INVITE:${invite.id}`, expiresAt: new Date(Date.now() + ENROLL_WINDOW_MS) },
    });
    const label = encodeURIComponent(`Yetari:${user.email ?? user.phoneE164 ?? user.id}`);
    return {
      enrollmentToken,
      alreadyEnrolled: secret === null,
      ...(secret ? { totpSecret: secret, otpauthUri: `otpauth://totp/${label}?secret=${secret}&issuer=Yetari&algorithm=SHA1&digits=6&period=30` } : {}),
    };
  }

  private async inviteCountry(grants: Grant[]): Promise<string | null> {
    for (const g of grants) {
      const t = await this.targetOf(g);
      if (t.countryCode) return t.countryCode;
    }
    return null;
  }

  /** Step 3: first authenticator code + staff confidentiality terms → access granted and signed in. */
  async activateInvite(
    token: string,
    input: { enrollmentToken: string; totpCode: string; acceptedLegal: LegalAcceptanceInput; deviceId: string; deviceName?: string },
    meta: { ip: string | null; userAgent: string | null },
  ) {
    const invite = await this.findLiveInvite(token);
    const ch = await this.prisma.mfaChallenge.findUnique({ where: { tokenHash: this.crypto.hmac('mfa', input.enrollmentToken) } });
    if (!ch || ch.consumedAt || ch.expiresAt.getTime() <= Date.now() || ch.method !== `INVITE:${invite.id}`) throw badRequest('INVITE_INVALID');
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: ch.userId } });
    const step = user.totpSecretEnc ? this.crypto.verifyTotp(this.crypto.decrypt(user.totpSecretEnc), input.totpCode) : null;
    if (step === null || (user.totpLastStep !== null && step <= user.totpLastStep)) {
      await this.prisma.mfaChallenge.update({ where: { id: ch.id }, data: { attempts: { increment: 1 } } });
      throw badRequest('MFA_INVALID');
    }
    await this.legal.assertCovers(input.acceptedLegal, true);
    const grants = invite.grants as unknown as Grant[];
    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.staffInvite.updateMany({ where: { id: invite.id, status: 'SENT' }, data: { status: 'ACCEPTED', acceptedBy: user.id } });
      if (consumed.count === 0) throw badRequest('INVITE_INVALID');
      await tx.mfaChallenge.update({ where: { id: ch.id }, data: { consumedAt: new Date() } });
      await tx.user.update({ where: { id: user.id }, data: { totpEnabledAt: user.totpEnabledAt ?? new Date(), totpLastStep: step } });
      await this.legal.accept(user.id, input.acceptedLegal, meta.ip, tx);
      for (const g of grants) {
        const exists = await tx.membership.findFirst({ where: { userId: user.id, role: 'STAFF', status: 'ACTIVE', staffRoleId: g.staffRoleId, scopeType: g.scopeType, scopeId: g.scopeId } });
        if (!exists) {
          await tx.membership.create({
            data: { userId: user.id, role: 'STAFF', staffRoleId: g.staffRoleId, scopeType: g.scopeType, scopeId: g.scopeId, endsAt: invite.accessEndsAt, createdBy: invite.invitedBy },
          });
        }
      }
      await this.audit.record(
        { actorId: user.id, action: 'team.invite.accept', targetType: 'staffMember', targetId: user.id, after: { grants, accessEndsAt: invite.accessEndsAt }, reason: `invite ${invite.id}`, ip: meta.ip },
        tx,
      );
    });
    const tokens = await this.sessions.create({
      userId: user.id,
      countryCode: user.countryCode,
      app: ADMIN_APP,
      deviceId: input.deviceId,
      deviceName: input.deviceName ?? null,
      method: `${invite.email ? 'EMAIL' : 'SMS'}+TOTP`,
      mfaVerified: true,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { status: 'SIGNED_IN' as const, ...tokens };
  }

  // ───────── Members ─────────

  private async isVisible(grants: { scopeType: string; scopeId: string }[], actor: Principal): Promise<boolean> {
    for (const g of grants) {
      try {
        if (can(actor, 'team.VIEW', await this.targetOf(g as Grant))) return true;
      } catch {
        // unknown scope: not visible
      }
    }
    return false;
  }

  private async checkVisible(grants: { scopeType: string; scopeId: string }[], actor: Principal) {
    if (!(await this.isVisible(grants, actor))) throw notFound();
  }

  private async staffMemberships(userId: string, tx: Tx | PrismaService = this.prisma) {
    return tx.membership.findMany({ where: { userId, role: 'STAFF', status: { in: ['ACTIVE', 'SUSPENDED'] } }, include: { staffRole: true }, orderBy: { createdAt: 'asc' } });
  }

  async listMembers(actor: Principal) {
    const rows = await this.prisma.membership.findMany({
      where: { role: 'STAFF', status: { in: ['ACTIVE', 'SUSPENDED'] } },
      include: { staffRole: true, user: { select: { id: true, displayName: true, phoneE164: true, email: true, status: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const lastUse = await this.lastAdminUse(rows.map((r) => r.userId));
    const byUser = new Map<string, typeof rows>();
    for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
    const out = [];
    for (const [userId, ms] of byUser) {
      if (!(await this.isVisible(ms, actor))) continue;
      const u = ms[0]!.user;
      out.push({
        userId,
        displayName: u.displayName,
        contact: mask(u.email ?? u.phoneE164 ?? ''),
        status: ms.every((m) => m.status === 'SUSPENDED') ? 'SUSPENDED' : 'ACTIVE',
        grants: ms.map((m) => ({ membershipId: m.id, position: m.staffRole?.key, nameFr: m.staffRole?.nameFr, nameEn: m.staffRole?.nameEn, scopeType: m.scopeType, scopeId: m.scopeId, endsAt: m.endsAt, status: m.status })),
        lastSignInAt: lastUse.get(userId) ?? null,
      });
    }
    return out;
  }

  private async lastAdminUse(userIds: string[]): Promise<Map<string, Date>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.prisma.session.groupBy({ by: ['userId'], where: { userId: { in: userIds }, app: ADMIN_APP }, _max: { lastUsedAt: true } });
    return new Map(rows.filter((r) => r._max.lastUsedAt).map((r) => [r.userId, r._max.lastUsedAt as Date]));
  }

  async member(userId: string, actor: Principal) {
    const ms = await this.staffMemberships(userId);
    if (ms.length === 0) throw notFound();
    await this.checkVisible(ms, actor);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const [sessions, actions, lastUse] = await Promise.all([
      this.prisma.session.findMany({ where: { userId, revokedAt: null, refreshExpiresAt: { gt: new Date() } }, orderBy: { lastUsedAt: 'desc' } }),
      this.prisma.adminAuditLog.findMany({ where: { actorId: userId }, orderBy: { createdAt: 'desc' }, take: RECENT_ACTIONS }),
      this.lastAdminUse([userId]),
    ]);
    return {
      userId,
      displayName: user.displayName,
      contact: mask(user.email ?? user.phoneE164 ?? ''),
      twoStepEnabled: Boolean(user.totpEnabledAt),
      grants: ms.map((m) => ({ membershipId: m.id, staffRoleId: m.staffRoleId, position: m.staffRole?.key, nameFr: m.staffRole?.nameFr, nameEn: m.staffRole?.nameEn, scopeType: m.scopeType, scopeId: m.scopeId, endsAt: m.endsAt, status: m.status })),
      lastSignInAt: lastUse.get(userId) ?? null,
      devices: sessions.map((s) => ({ id: s.id, app: s.app, deviceName: s.deviceName, lastUsedAt: s.lastUsedAt, createdAt: s.createdAt })),
      recentActions: actions.map((a) => ({ action: a.action, targetType: a.targetType, targetId: a.targetId, reason: a.reason, createdAt: a.createdAt })),
    };
  }

  /** Change positions/scopes/end date. Takes effect on the member's next request. */
  async updateMember(userId: string, input: { grants: Grant[]; accessEndsAt?: Date | null; reason: string }, actor: Principal) {
    const current = await this.staffMemberships(userId);
    if (current.length === 0) throw notFound();
    for (const m of current) assertCan(actor, 'team.EDIT', await this.targetOf({ scopeType: m.scopeType as Grant['scopeType'], scopeId: m.scopeId }));
    const { sensitive, ownerGrant } = await this.checkGrants(input.grants, actor);
    const wasOwner = current.some((m) => m.staffRole?.key === OWNER_ROLE_KEY && m.status === 'ACTIVE');
    if (wasOwner && !ownerGrant) await this.assertNotLastOwner(userId);
    const added = input.grants.filter(
      (g) => !current.some((m) => m.staffRoleId === g.staffRoleId && m.scopeType === g.scopeType && m.scopeId === g.scopeId),
    );
    const addedSensitive =
      sensitive &&
      (await this.prisma.staffRole.count({ where: { id: { in: added.map((g) => g.staffRoleId) }, requiresOwnerConfirmation: true } })) > 0;
    if (addedSensitive && (await this.needsSecondOwner(actor.userId))) {
      const change = await this.prisma.$transaction(async (tx) => {
        const row = await tx.staffAccessChange.create({
          data: { targetUserId: userId, payload: { grants: input.grants, accessEndsAt: input.accessEndsAt ?? null } as unknown as Prisma.InputJsonValue, requestedBy: actor.userId, reason: input.reason },
        });
        await this.audit.record({ actorId: actor.userId, action: 'team.access.request', targetType: 'staffMember', targetId: userId, after: row.payload, reason: input.reason, ip: actor.ip }, tx);
        return row;
      });
      return { status: 'PENDING_OWNER_CONFIRMATION' as const, changeId: change.id };
    }
    await this.applyGrants(userId, input.grants, input.accessEndsAt ?? null, actor, input.reason);
    return { status: 'APPLIED' as const };
  }

  private async applyGrants(userId: string, grants: Grant[], accessEndsAt: Date | null, actor: Pick<Principal, 'userId' | 'ip'>, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.staffMemberships(userId, tx);
      await tx.membership.updateMany({ where: { userId, role: 'STAFF', status: { in: ['ACTIVE', 'SUSPENDED'] } }, data: { status: 'REMOVED' } });
      for (const g of grants) {
        await tx.membership.create({ data: { userId, role: 'STAFF', staffRoleId: g.staffRoleId, scopeType: g.scopeType, scopeId: g.scopeId, endsAt: accessEndsAt, createdBy: actor.userId } });
      }
      await this.audit.record(
        {
          actorId: actor.userId,
          action: 'team.access.change',
          targetType: 'staffMember',
          targetId: userId,
          before: before.map((m) => ({ position: m.staffRole?.key, scopeType: m.scopeType, scopeId: m.scopeId, endsAt: m.endsAt })),
          after: { grants, accessEndsAt },
          reason,
          ip: actor.ip,
        },
        tx,
      );
      if ((await this.ownerIds(tx)).length === 0) throw conflict('LAST_OWNER');
    });
  }

  async listAccessChanges(actor: Principal) {
    if (!isOwner(actor)) return [];
    return this.prisma.staffAccessChange.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'desc' } });
  }

  /** A second Owner confirms or rejects a sensitive grant (separation of duties). */
  async decideAccessChange(id: string, approve: boolean, actor: Principal, reason: string) {
    if (!isOwner(actor)) throw forbidden('OWNER_CONFIRMATION_REQUIRED');
    const change = await this.prisma.staffAccessChange.findUnique({ where: { id } });
    if (!change || change.status !== 'PENDING') throw notFound();
    if (change.requestedBy === actor.userId) throw forbidden('SELF_APPROVAL');
    const payload = change.payload as unknown as { grants: Grant[]; accessEndsAt: string | null };
    if (approve) {
      await this.applyGrants(change.targetUserId, payload.grants, payload.accessEndsAt ? new Date(payload.accessEndsAt) : null, actor, reason);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.staffAccessChange.update({ where: { id }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedBy: actor.userId, decidedAt: new Date() } });
      await this.audit.record({ actorId: actor.userId, action: approve ? 'team.access.approve' : 'team.access.reject', targetType: 'staffMember', targetId: change.targetUserId, reason, ip: actor.ip }, tx);
    });
    return { ok: true };
  }

  private async assertNotLastOwner(userId: string, tx: Tx | PrismaService = this.prisma) {
    const owners = await this.ownerIds(tx);
    if (owners.includes(userId) && owners.length <= 1) throw conflict('LAST_OWNER');
  }

  /** Suspend (temporary) or remove (permanent): every session on every device ends at once (§16.25). */
  async setStatus(userId: string, action: 'suspend' | 'reactivate' | 'remove', actor: Principal, reason: string) {
    const ms = await this.staffMemberships(userId);
    if (ms.length === 0) throw notFound();
    for (const m of ms) assertCan(actor, 'team.EDIT', await this.targetOf({ scopeType: m.scopeType as Grant['scopeType'], scopeId: m.scopeId }));
    if (action !== 'reactivate') await this.assertNotLastOwner(userId);
    const from = action === 'reactivate' ? 'SUSPENDED' : undefined;
    const to = action === 'suspend' ? 'SUSPENDED' : action === 'remove' ? 'REMOVED' : 'ACTIVE';
    await this.prisma.$transaction(async (tx) => {
      await tx.membership.updateMany({
        where: { userId, role: 'STAFF', status: from ? from : { in: ['ACTIVE', 'SUSPENDED'] } },
        data: { status: to },
      });
      await this.audit.record(
        { actorId: actor.userId, action: `team.member.${action}`, targetType: 'staffMember', targetId: userId, before: ms.map((m) => ({ position: m.staffRole?.key, status: m.status })), after: { status: to }, reason, ip: actor.ip },
        tx,
      );
      if (action !== 'reactivate' && (await this.ownerIds(tx)).length === 0) throw conflict('LAST_OWNER');
    });
    const revoked = action === 'reactivate' ? 0 : await this.sessions.revokeAllForUser(userId, `team-${action}`);
    return { ok: true, sessionsEnded: revoked };
  }

  /** End dates (§16.25): closes ended access and its dashboard sessions. The guard already refuses it on time. */
  async expireEndedAccess(now = new Date()): Promise<number> {
    const ended = await this.prisma.membership.findMany({ where: { role: 'STAFF', status: 'ACTIVE', endsAt: { lte: now } }, select: { id: true, userId: true } });
    if (ended.length === 0) return 0;
    await this.prisma.$transaction(async (tx) => {
      await tx.membership.updateMany({ where: { id: { in: ended.map((e) => e.id) }, status: 'ACTIVE' }, data: { status: 'EXPIRED' } });
      for (const e of ended) {
        await this.audit.record({ actorId: 'system', action: 'team.access.expired', targetType: 'staffMember', targetId: e.userId, after: { membershipId: e.id }, reason: 'end date reached' }, tx);
      }
    });
    for (const userId of new Set(ended.map((e) => e.userId))) {
      const left = await this.prisma.membership.count({ where: { userId, role: 'STAFF', status: 'ACTIVE' } });
      if (left === 0) await this.sessions.revokeAllForUser(userId, 'team-access-expired', { appOnly: ADMIN_APP });
    }
    return ended.length;
  }

  /** Monthly access review (§16.25): who has what, last use, and unused access to remove. */
  async accessReview(actor: Principal) {
    const unusedDays = (await this.rules.get('security.team.accessReviewUnusedDays')).value as number;
    const members = await this.listMembers(actor);
    const cutoff = Date.now() - unusedDays * DAY_MS;
    return {
      generatedAt: new Date().toISOString(),
      unusedAfterDays: unusedDays,
      members: members.map((m) => ({ ...m, unused: !m.lastSignInAt || m.lastSignInAt.getTime() < cutoff })),
    };
  }

  /**
   * First Owner (bootstrap): only when no Owner exists yet. Used by
   * `pnpm --filter @yetari/api staff:bootstrap-owner`; prints the invite link.
   */
  async bootstrapOwnerInvite(input: { displayName: string; phone?: string; email?: string; language?: string }) {
    if ((await this.ownerIds()).length > 0) throw conflict('LAST_OWNER', { reason: 'An Owner already exists; use the Team page' });
    const owner = await this.prisma.staffRole.findUnique({ where: { key: OWNER_ROLE_KEY } });
    if (!owner) throw new Error('Run the seed first (staff positions missing)');
    const phoneE164 = input.phone ? normalisePhone(input.phone, await this.countryRules('CM')) : null;
    const email = input.email ? normaliseEmail(input.email) : null;
    const token = this.crypto.randomToken();
    const validity = (await this.rules.get('security.team.inviteValidity')).value as number;
    const invite = await this.prisma.$transaction(async (tx) => {
      const row = await tx.staffInvite.create({
        data: {
          tokenHash: this.crypto.hmac('invite', token),
          displayName: input.displayName,
          phoneE164,
          email,
          language: input.language ?? 'fr',
          grants: [{ staffRoleId: owner.id, scopeType: 'PLATFORM', scopeId: '*' }] as unknown as Prisma.InputJsonValue,
          status: 'SENT',
          invitedBy: 'bootstrap',
          reason: 'First Owner (bootstrap)',
          expiresAt: new Date(Date.now() + validity * SECOND_MS),
        },
      });
      await this.audit.record({ actorId: 'bootstrap', action: 'team.invite', targetType: 'staffInvite', targetId: row.id, after: { displayName: row.displayName, position: OWNER_ROLE_KEY }, reason: 'First Owner (bootstrap)' }, tx);
      return row;
    });
    return { inviteId: invite.id, link: `${this.env.ADMIN_PUBLIC_URL.replace(/\/$/, '')}/invite/${token}`, expiresAt: invite.expiresAt };
  }
}
