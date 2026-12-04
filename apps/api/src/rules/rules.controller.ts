import { Body, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { CurrentPrincipal, RequirePermission } from '../auth/decorators';
import { assertCan, can, type Principal } from '../auth/principal';
import { PrismaService } from '../prisma/prisma.service';
import { approvePermission, targetOfContext, targetOfScope } from './rule-authz';
import { parseAt, scopeFromQuery } from '../common/query';
import { LOCKED_PROTECTIONS } from './locked-protections';
import { RULE_GROUPS } from './registry';
import { RulesService, type ChangeRequest } from './rules.service';
import { ScopeService } from './scope.service';

/**
 * Admin Rules center API (§16.39). Every write is audited with its reason.
 * Viewing needs rules.VIEW in the scope; changing a rule needs the rule's own
 * permission (e.g. security.EDIT) in the scope being changed; approving needs
 * the matching APPROVE permission and a different person.
 */
@Controller('v1/admin/rules')
@RequirePermission('rules.VIEW')
export class RulesController {
  constructor(
    private readonly rules: RulesService,
    private readonly audit: AuditService,
    private readonly scopes: ScopeService,
    private readonly prisma: PrismaService,
  ) {}

  private async change(id: string) {
    const c = await this.prisma.ruleChange.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Change not found');
    return { change: c, target: await targetOfScope(this.scopes, c.scopeLevel, c.scopeId) };
  }

  /** The registry the admin screens are generated from. */
  @Get('registry')
  registry() {
    return { groups: RULE_GROUPS, rules: this.rules.registry(), lockedProtections: LOCKED_PROTECTIONS };
  }

  /** Every rule's value in force at a scope (one query), for the admin overview. */
  @Get('resolved')
  async resolvedAll(@CurrentPrincipal() p: Principal, @Query() q: { country?: string; city?: string; zone?: string; at?: string }) {
    const ctx = scopeFromQuery(q);
    assertCan(p, 'rules.VIEW', await targetOfContext(this.scopes, ctx));
    const scope = await this.scopes.resolve(ctx);
    const all = await this.rules.resolveMany(this.rules.registry().map((r) => r.key), scope, parseAt(q.at));
    return { scope: { chain: scope.chain, countryCode: scope.countryCode, timeZone: scope.timeZone }, values: all };
  }

  /** Changes waiting for approval, limited to the person's scopes. */
  @Get('pending')
  async pending(@CurrentPrincipal() p: Principal) {
    const rows = await this.rules.pending();
    const visible = [];
    for (const c of rows) if (can(p, 'rules.VIEW', await targetOfScope(this.scopes, c.scopeLevel, c.scopeId))) visible.push(c);
    return visible;
  }

  @Get(':key')
  async detail(
    @CurrentPrincipal() p: Principal,
    @Param('key') key: string,
    @Query() q: { country?: string; city?: string; zone?: string; at?: string },
  ) {
    const definition = this.rules.definition(key); // 404 before any query starts
    const ctx = scopeFromQuery(q);
    assertCan(p, 'rules.VIEW', await targetOfContext(this.scopes, ctx));
    const [resolved, history, audit] = await Promise.all([
      this.rules.get(key, ctx, parseAt(q.at)),
      this.rules.history(key),
      this.audit.listForTargetPrefix('rule', `${key}|`),
    ]);
    // History and audit only for scopes the person can see.
    const visible: typeof history = [];
    for (const c of history) if (can(p, 'rules.VIEW', await targetOfScope(this.scopes, c.scopeLevel, c.scopeId))) visible.push(c);
    const auditVisible = can(p, 'audit.VIEW', {}) ? audit : audit.filter((a) => visible.some((c) => a.targetId.startsWith(`${c.key}|${c.scopeLevel}|${c.scopeId}`)));
    return { definition, resolved, history: visible, audit: auditVisible, canEdit: can(p, definition.permission, await targetOfContext(this.scopes, ctx)) };
  }

  @Post(':key/changes')
  async create(@CurrentPrincipal() p: Principal, @Param('key') key: string, @Body() body: Omit<ChangeRequest, 'key'>) {
    const def = this.rules.definition(key);
    assertCan(p, def.permission, await targetOfScope(this.scopes, body.scopeLevel, body.scopeId));
    return this.rules.change({ ...body, key }, { id: p.userId, ip: p.ip });
  }

  @Post('changes/:id/approve')
  async approve(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() body: { reason: string }) {
    const { change, target } = await this.change(id);
    assertCan(p, approvePermission(this.rules.definition(change.key).permission), target);
    return this.rules.approve(id, { id: p.userId, ip: p.ip }, body?.reason);
  }

  @Post('changes/:id/reject')
  async reject(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() body: { reason: string }) {
    const { change, target } = await this.change(id);
    assertCan(p, approvePermission(this.rules.definition(change.key).permission), target);
    return this.rules.reject(id, { id: p.userId, ip: p.ip }, body?.reason);
  }

  @Post('changes/:id/rollback')
  async rollback(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() body: { reason: string }) {
    const { change, target } = await this.change(id);
    assertCan(p, this.rules.definition(change.key).permission, target);
    return this.rules.rollback(id, { id: p.userId, ip: p.ip }, body?.reason);
  }
}
