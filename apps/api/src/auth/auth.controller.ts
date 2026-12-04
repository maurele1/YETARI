import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { canEnableLanguage, languageName } from '@yetari/i18n';
import type { Request } from 'express';
import { z } from 'zod';
import { badRequest, forbidden, notFound, parse } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService, publicUser, type Device } from './auth.service';
import { AllowPendingLegal, CurrentPrincipal, Public } from './decorators';
import { legalAcceptanceSchema, LegalService } from './legal.service';
import { OtpService } from './otp.service';
import { permissionsOf, type Principal } from './principal';
import { ALL_PERMISSIONS, WILDCARD } from './permissions';
import { APPS, SessionService } from './session.service';

const OK = 200; // not-a-rule: HTTP status

const app = z.enum(APPS);
const deviceSchema = {
  deviceId: z.string().min(8).max(128),
  deviceName: z.string().max(80).optional(),
};
const channel = z.enum(['SMS', 'WHATSAPP', 'EMAIL']);

function device(req: Request, body: { deviceId: string; deviceName?: string }): Device {
  return {
    deviceId: body.deviceId,
    deviceName: body.deviceName ?? null,
    ip: req.ip ?? null,
    userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
  };
}

/** Sign-in (§10.2, §16.20). Public endpoints; every answer uses error codes the apps translate. */
@Controller('v1/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Get('methods')
  async methods(@Query('country') country?: string) {
    const c = await this.auth.country(country);
    const methods = await this.auth.methods(c.code);
    return {
      country: c.code,
      callingCode: c.callingCode,
      methods,
      languages: c.languages.filter((l) => canEnableLanguage(l)).map((code) => ({ code, name: languageName(code) })),
      defaultLanguage: c.defaultLanguage,
    };
  }

  @Public()
  @Post('otp/request')
  @HttpCode(OK)
  request(@Body() body: unknown, @Req() req: Request) {
    const b = parse(
      z.object({ channel, identifier: z.string().min(3).max(254), country: z.string().length(2).optional(), app, language: z.string().max(10).optional() }),
      body,
    );
    return this.auth.requestCode({ ...b, ip: req.ip ?? null });
  }

  @Public()
  @Post('otp/verify')
  @HttpCode(OK)
  verify(@Body() body: unknown, @Req() req: Request) {
    const b = parse(
      z.object({
        challengeId: z.string().uuid(),
        code: z.string().max(10),
        app,
        ...deviceSchema,
        trustDevice: z.boolean().optional(),
        language: z.string().max(10).optional(),
        acceptedLegal: legalAcceptanceSchema.optional(),
        marketingConsent: z.boolean().optional(),
        displayName: z.string().max(80).optional(),
      }),
      body,
    );
    return this.auth.verifyCode({ ...b, device: device(req, b) });
  }

  @Public()
  @Post('pin/sign-in')
  @HttpCode(OK)
  pin(@Body() body: unknown, @Req() req: Request) {
    const b = parse(
      z.object({
        identifierType: z.enum(['PHONE', 'EMAIL']),
        identifier: z.string().min(3).max(254),
        country: z.string().length(2).optional(),
        pin: z.string().max(12),
        app,
        deviceSecret: z.string().min(16).max(128),
        ...deviceSchema,
      }),
      body,
    );
    return this.auth.pinSignIn({ ...b, device: device(req, b) });
  }

  @Public()
  @Post('mfa/verify')
  @HttpCode(OK)
  mfa(@Body() body: unknown, @Req() req: Request) {
    const b = parse(z.object({ mfaToken: z.string().min(16).max(128), code: z.string().max(10) }), body);
    return this.auth.verifyMfa(b.mfaToken, b.code, { deviceId: '', ip: req.ip ?? null, userAgent: (req.headers['user-agent'] as string) ?? null });
  }

  @Public()
  @Post('refresh')
  @HttpCode(OK)
  refresh(@Body() body: unknown) {
    const b = parse(z.object({ refreshToken: z.string().min(16).max(128) }), body);
    return this.sessions.refresh(b.refreshToken);
  }

  @AllowPendingLegal()
  @Post('logout')
  @HttpCode(OK)
  async logout(@CurrentPrincipal() p: Principal) {
    await this.sessions.revoke([p.sessionId], 'logout');
    return { ok: true };
  }

  /** "Déconnexion partout" (§2C.1): every session of this account, on every device. */
  @AllowPendingLegal()
  @Post('logout-all')
  @HttpCode(OK)
  async logoutAll(@CurrentPrincipal() p: Principal) {
    const revoked = await this.sessions.revokeAllForUser(p.userId, 'logout-everywhere');
    return { ok: true, revoked };
  }
}

/** The signed-in person's own account, devices and settings (§2C.1). */
@Controller('v1/me')
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly legal: LegalService,
  ) {}

  @AllowPendingLegal()
  @Get()
  async me(@CurrentPrincipal() p: Principal) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: p.userId } });
    const perms = permissionsOf(p);
    return {
      user: { ...publicUser(user, false), pinSet: Boolean(user.pinHash), twoStepEnabled: Boolean(user.totpEnabledAt), marketingConsent: Boolean(user.marketingConsentAt) },
      memberships: p.memberships.map((m) => ({ role: m.role, scopeType: m.scopeType, scopeId: m.scopeId, position: m.staffRoleKey, endsAt: m.endsAt })),
      staff: p.staff.map((g) => ({ position: g.roleKey, scopeType: g.scopeType, scopeId: g.scopeId })),
      permissions: perms.includes(WILDCARD) ? [...ALL_PERMISSIONS] : perms,
      legalPending: p.legalPending,
      app: p.app,
    };
  }

  /** Profile and language (§12.8: saved on the server, used by every device and message). */
  @AllowPendingLegal()
  @Patch()
  async update(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const b = parse(
      z.object({ displayName: z.string().max(80).optional(), preferredLanguage: z.string().max(10).optional(), marketingConsent: z.boolean().optional() }),
      body,
    );
    if (b.preferredLanguage !== undefined) {
      if (!canEnableLanguage(b.preferredLanguage)) throw badRequest('LANGUAGE_NOT_READY');
      if (p.countryCode) {
        const c = await this.prisma.country.findUnique({ where: { code: p.countryCode } });
        if (c && !c.languages.includes(b.preferredLanguage)) throw badRequest('LANGUAGE_NOT_READY');
      }
    }
    const user = await this.prisma.user.update({
      where: { id: p.userId },
      data: {
        ...(b.displayName !== undefined ? { displayName: b.displayName.trim() || null } : {}),
        ...(b.preferredLanguage !== undefined ? { preferredLanguage: b.preferredLanguage } : {}),
        ...(b.marketingConsent !== undefined ? { marketingConsentAt: b.marketingConsent ? new Date() : null } : {}),
      },
    });
    return publicUser(user, false);
  }

  @AllowPendingLegal()
  @Get('legal')
  async legalStatus(@CurrentPrincipal() p: Principal) {
    const isStaff = p.app === 'admin';
    const docs = await this.legal.currentTexts(this.legal.requiredKinds(isStaff));
    const accepted = await this.prisma.legalAcceptance.findMany({ where: { userId: p.userId }, include: { document: true }, orderBy: { acceptedAt: 'desc' } });
    return {
      pending: p.legalPending,
      current: docs.map((d) => ({ kind: d.kind, version: d.version, titleFr: d.titleFr, titleEn: d.titleEn, bodyFr: d.bodyFr, bodyEn: d.bodyEn })),
      accepted: accepted.map((a) => ({ kind: a.document.kind, version: a.document.version, acceptedAt: a.acceptedAt })),
    };
  }

  @AllowPendingLegal()
  @Post('legal/accept')
  @HttpCode(OK)
  async accept(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const b = parse(z.object({ accepted: legalAcceptanceSchema.min(1) }), body);
    await this.legal.accept(p.userId, b.accepted, p.ip);
    return { pending: await this.legal.pending(p.userId, p.app === 'admin') };
  }

  @Get('sessions')
  async listSessions(@CurrentPrincipal() p: Principal) {
    const rows = await this.prisma.session.findMany({
      where: { userId: p.userId, revokedAt: null, refreshExpiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' },
    });
    return rows.map((s) => ({ id: s.id, app: s.app, deviceName: s.deviceName, method: s.method, createdAt: s.createdAt, lastUsedAt: s.lastUsedAt, current: s.id === p.sessionId }));
  }

  /** Only the owner can end their own sessions (another user's id is simply not found). */
  @Delete('sessions/:id')
  async endSession(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const s = await this.prisma.session.findFirst({ where: { id, userId: p.userId } });
    if (!s) throw notFound();
    await this.sessions.revoke([id], 'ended-by-user');
    return { ok: true };
  }

  @Get('devices')
  async devices(@CurrentPrincipal() p: Principal) {
    const rows = await this.prisma.trustedDevice.findMany({ where: { userId: p.userId, revokedAt: null }, orderBy: { trustedAt: 'desc' } });
    return rows.map((d) => ({ id: d.id, name: d.name, trustedAt: d.trustedAt, lastUsedAt: d.lastUsedAt }));
  }

  @Delete('devices/:id')
  async forgetDevice(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const r = await this.prisma.trustedDevice.updateMany({ where: { id, userId: p.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (r.count === 0) throw notFound();
    return { ok: true };
  }

  /** Step-up (§2C: sensitive changes need a fresh code): sends a code to the account's own phone or e-mail. */
  @Post('step-up/request')
  @HttpCode(OK)
  async stepUpRequest(@CurrentPrincipal() p: Principal, @Body() body: unknown, @Req() req: Request) {
    const b = parse(z.object({ channel: channel.optional() }), body);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: p.userId } });
    const ch = b.channel ?? (user.phoneE164 ? 'SMS' : 'EMAIL');
    const destination = ch === 'EMAIL' ? user.email : user.phoneE164;
    if (!destination) throw badRequest('METHOD_NOT_AVAILABLE');
    return this.otp.request({
      channel: ch,
      destination,
      purpose: 'STEP_UP',
      app: p.app,
      countryCode: user.countryCode,
      userId: user.id,
      ip: req.ip ?? null,
      language: user.preferredLanguage,
    });
  }

  @Post('step-up/verify')
  @HttpCode(OK)
  async stepUpVerify(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const b = parse(z.object({ challengeId: z.string().uuid(), code: z.string().max(10) }), body);
    const ch = await this.otp.verify(b.challengeId, b.code, { consume: true, purpose: 'STEP_UP' });
    if (ch.userId !== p.userId) throw forbidden();
    await this.sessions.markStepUp(p.sessionId);
    return { ok: true };
  }

  /** Set or change the PIN (§16.20) — needs a recent code. Trusts this device for PIN sign-in. */
  @Put('pin')
  async setPin(@CurrentPrincipal() p: Principal, @Body() body: unknown, @Req() req: Request) {
    const b = parse(z.object({ pin: z.string().max(12), ...deviceSchema }), body);
    if (!(await this.auth.stepUpWindowOk(p))) throw forbidden('STEP_UP_REQUIRED');
    await this.auth.setPin(p.userId, b.pin);
    const deviceSecret = await this.auth.trustDevice(p.userId, device(req, b));
    return { ok: true, deviceSecret };
  }
}

/** Current legal texts, readable before sign-up (§16.13). */
@Controller('v1/legal')
export class LegalController {
  constructor(private readonly legal: LegalService) {}

  @Public()
  @Get('current')
  async current(@Query('audience') audience?: string) {
    const docs = await this.legal.currentTexts(this.legal.requiredKinds(audience === 'staff'));
    return docs.map((d) => ({ kind: d.kind, version: d.version, titleFr: d.titleFr, titleEn: d.titleEn, bodyFr: d.bodyFr, bodyEn: d.bodyEn, publishedAt: d.publishedAt }));
  }
}
