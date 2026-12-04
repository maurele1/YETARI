import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { CurrentPrincipal, Public, RequirePermission } from '../auth/decorators';
import { legalAcceptanceSchema, LegalService } from '../auth/legal.service';
import { PERMISSION_CATALOGUE } from '../auth/permissions';
import { assertCan, type Principal } from '../auth/principal';
import { parse } from '../common/errors';
import { TeamService } from './team.service';

const OK = 200; // not-a-rule: HTTP status
const reason = z.string().trim().min(3).max(500);
const grant = z.object({
  staffRoleId: z.string().uuid(),
  scopeType: z.enum(['PLATFORM', 'COUNTRY', 'CITY']),
  scopeId: z.string().min(1).max(64),
});
const grants = z.array(grant).min(1).max(20);
const endsAt = z
  .string()
  .datetime({ offset: true })
  .nullable()
  .optional()
  .transform((v) => (v ? new Date(v) : v === null ? null : undefined));

/** Team page (§16.25). Server-enforced; the dashboard also hides what a person cannot use. */
@Controller('v1/admin/team')
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @RequirePermission('team.VIEW')
  @Get('permissions')
  catalogue() {
    return PERMISSION_CATALOGUE;
  }

  @RequirePermission('team.VIEW')
  @Get('roles')
  roles() {
    return this.team.listRoles();
  }

  @RequirePermission('team.EDIT')
  @Post('roles')
  createRole(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const b = parse(roleSchema.extend({ reason }), body);
    return this.team.saveRole(b, p, b.reason);
  }

  @RequirePermission('team.EDIT')
  @Put('roles/:id')
  updateRole(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const b = parse(roleSchema.extend({ reason }), body);
    return this.team.saveRole({ ...b, id }, p, b.reason);
  }

  @RequirePermission('team.VIEW')
  @Get('members')
  members(@CurrentPrincipal() p: Principal) {
    return this.team.listMembers(p);
  }

  @RequirePermission('team.VIEW')
  @Get('members/:userId')
  member(@CurrentPrincipal() p: Principal, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.team.member(userId, p);
  }

  @RequirePermission('team.EDIT')
  @Put('members/:userId/access')
  updateAccess(@CurrentPrincipal() p: Principal, @Param('userId', new ParseUUIDPipe()) userId: string, @Body() body: unknown) {
    const b = parse(z.object({ grants, accessEndsAt: endsAt, reason }), body);
    return this.team.updateMember(userId, { grants: b.grants, accessEndsAt: b.accessEndsAt ?? null, reason: b.reason }, p);
  }

  @RequirePermission('team.EDIT')
  @Post('members/:userId/:action')
  @HttpCode(OK)
  setStatus(
    @CurrentPrincipal() p: Principal,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Param('action') action: string,
    @Body() body: unknown,
  ) {
    const a = parse(z.enum(['suspend', 'reactivate', 'remove']), action);
    const b = parse(z.object({ reason }), body);
    return this.team.setStatus(userId, a, p, b.reason);
  }

  @RequirePermission('team.VIEW')
  @Get('invites')
  invites(@CurrentPrincipal() p: Principal) {
    return this.team.listInvites(p);
  }

  @RequirePermission('team.EDIT')
  @Post('invites')
  invite(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const b = parse(
      z.object({
        displayName: z.string().trim().min(2).max(80),
        phone: z.string().max(30).optional(),
        email: z.string().max(254).optional(),
        country: z.string().length(2).optional(),
        language: z.string().max(10).optional(),
        grants,
        accessEndsAt: endsAt,
        reason,
      }),
      body,
    );
    return this.team.invite({ ...b, accessEndsAt: b.accessEndsAt ?? null }, p);
  }

  @RequirePermission('team.APPROVE')
  @Post('invites/:id/confirm')
  @HttpCode(OK)
  confirm(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.team.confirmInvite(id, p, parse(z.object({ reason }), body).reason);
  }

  @RequirePermission('team.EDIT')
  @Post('invites/:id/revoke')
  @HttpCode(OK)
  revoke(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.team.revokeInvite(id, p, parse(z.object({ reason }), body).reason);
  }

  @RequirePermission('team.APPROVE')
  @Get('access-changes')
  accessChanges(@CurrentPrincipal() p: Principal) {
    return this.team.listAccessChanges(p);
  }

  @RequirePermission('team.APPROVE')
  @Post('access-changes/:id/:decision')
  @HttpCode(OK)
  decide(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Param('decision') decision: string, @Body() body: unknown) {
    const d = parse(z.enum(['approve', 'reject']), decision);
    return this.team.decideAccessChange(id, d === 'approve', p, parse(z.object({ reason }), body).reason);
  }

  @RequirePermission('team.VIEW')
  @Get('access-review')
  review(@CurrentPrincipal() p: Principal) {
    return this.team.accessReview(p);
  }
}

const roleSchema = z.object({
  nameFr: z.string().trim().min(2).max(80),
  nameEn: z.string().trim().min(2).max(80),
  permissions: z.array(z.string().max(64)).max(300),
  moneyLimits: z.record(z.string(), z.record(z.string().length(3), z.string().regex(/^\d+$/))).optional(),
  requiresOwnerConfirmation: z.boolean().optional(),
});

/** Public invitation flow: link → code to the invited phone/e-mail → authenticator → access. */
@Controller('v1/team-invites')
export class InviteController {
  constructor(private readonly team: TeamService) {}

  @Public()
  @Get(':token')
  describe(@Param('token') token: string) {
    return this.team.describeInvite(token);
  }

  @Public()
  @Post(':token/start')
  @HttpCode(OK)
  start(@Param('token') token: string, @Req() req: Request) {
    return this.team.startInvite(token, req.ip ?? null);
  }

  @Public()
  @Post(':token/verify')
  @HttpCode(OK)
  verify(@Param('token') token: string, @Body() body: unknown) {
    const b = parse(z.object({ challengeId: z.string().uuid(), code: z.string().max(10) }), body);
    return this.team.verifyInvite(token, b.challengeId, b.code);
  }

  @Public()
  @Post(':token/activate')
  @HttpCode(OK)
  activate(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(
      z.object({
        enrollmentToken: z.string().min(16).max(128),
        totpCode: z.string().max(10),
        acceptedLegal: legalAcceptanceSchema,
        deviceId: z.string().min(8).max(128),
        deviceName: z.string().max(80).optional(),
      }),
      body,
    );
    return this.team.activateInvite(token, b, { ip: req.ip ?? null, userAgent: (req.headers['user-agent'] as string) ?? null });
  }
}

/** Legal texts versions (§16.13, §2C.6 "legal texts versions"): publishing a new version asks everyone to accept it. */
@Controller('v1/admin/legal')
export class AdminLegalController {
  constructor(private readonly legal: LegalService) {}

  @RequirePermission('legal.EDIT')
  @Post()
  publish(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const b = parse(
      z.object({
        kind: z.enum(['TERMS', 'PRIVACY', 'STAFF_CONFIDENTIALITY']),
        version: z.string().trim().min(1).max(40),
        titleFr: z.string().min(2).max(200),
        titleEn: z.string().min(2).max(200),
        bodyFr: z.string().min(10).max(200_000),
        bodyEn: z.string().min(10).max(200_000),
        reason,
      }),
      body,
    );
    assertCan(p, 'legal.EDIT', {}); // legal texts are platform-wide
    const { reason: r, ...doc } = b;
    return this.legal.publish(doc, { id: p.userId, ip: p.ip }, r);
  }
}
