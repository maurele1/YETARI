import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { InterimStaffGuard, type StaffRequest } from '../auth/interim-staff.guard';
import { AuditService } from '../audit/audit.service';
import { parseAt, scopeFromQuery } from '../common/query';
import { LOCKED_PROTECTIONS } from './locked-protections';
import { RULE_GROUPS } from './registry';
import { RulesService, type ChangeRequest } from './rules.service';

/** Admin Rules center API (§16.39). Every write is audited with its reason. */
@Controller('v1/admin/rules')
@UseGuards(InterimStaffGuard)
export class RulesController {
  constructor(
    private readonly rules: RulesService,
    private readonly audit: AuditService,
  ) {}

  /** The registry the admin screens are generated from. */
  @Get('registry')
  registry() {
    return { groups: RULE_GROUPS, rules: this.rules.registry(), lockedProtections: LOCKED_PROTECTIONS };
  }

  @Get('pending')
  pending() {
    return this.rules.pending();
  }

  @Get(':key')
  async detail(
    @Param('key') key: string,
    @Query() q: { country?: string; city?: string; zone?: string; at?: string },
  ) {
    const definition = this.rules.definition(key); // 404 before any query starts
    const [resolved, history, audit] = await Promise.all([
      this.rules.get(key, scopeFromQuery(q), parseAt(q.at)),
      this.rules.history(key),
      this.audit.listForTargetPrefix('rule', `${key}|`),
    ]);
    return { definition, resolved, history, audit };
  }

  @Post(':key/changes')
  change(@Param('key') key: string, @Body() body: Omit<ChangeRequest, 'key'>, @Req() req: StaffRequest) {
    return this.rules.change({ ...body, key }, req.actor);
  }

  @Post('changes/:id/approve')
  approve(@Param('id') id: string, @Body() body: { reason: string }, @Req() req: StaffRequest) {
    return this.rules.approve(id, req.actor, body?.reason);
  }

  @Post('changes/:id/reject')
  reject(@Param('id') id: string, @Body() body: { reason: string }, @Req() req: StaffRequest) {
    return this.rules.reject(id, req.actor, body?.reason);
  }

  @Post('changes/:id/rollback')
  rollback(@Param('id') id: string, @Body() body: { reason: string }, @Req() req: StaffRequest) {
    return this.rules.rollback(id, req.actor, body?.reason);
  }
}
