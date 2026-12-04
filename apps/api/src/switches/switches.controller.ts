import { Body, Controller, Get, Header, Param, Post, Query } from '@nestjs/common';
import { CurrentPrincipal, Public, RequirePermission } from '../auth/decorators';
import { assertCan, type Principal } from '../auth/principal';
import { targetOfContext, targetOfScope } from '../rules/rule-authz';
import { parseAt, scopeFromQuery } from '../common/query';
import { MODULES, type ModuleState, type ScopeLevel, type TimeWindow } from '../rules/registry';
import { ScopeService } from '../rules/scope.service';
import { SwitchesService } from './switches.service';

/**
 * Public, server-driven switches read by every app on start and periodically
 * (§16.52). Contains no secrets and no per-user data.
 */
@Controller('v1/config')
export class PublicSwitchesController {
  constructor(private readonly switches: SwitchesService) {}

  @Public()
  @Get('switches')
  @Header('Cache-Control', 'public, max-age=60')
  get(@Query() q: { country?: string; city?: string; zone?: string }) {
    return this.switches.snapshot(scopeFromQuery(q));
  }
}

@Controller('v1/admin/modules')
@RequirePermission('switches.VIEW')
export class AdminModulesController {
  constructor(
    private readonly switches: SwitchesService,
    private readonly scopes: ScopeService,
  ) {}

  /** Module matrix at a scope, with definitions and where each state comes from. */
  @Get()
  async list(@CurrentPrincipal() p: Principal, @Query() q: { country?: string; city?: string; zone?: string; at?: string }) {
    const ctx = scopeFromQuery(q);
    assertCan(p, 'switches.VIEW', await targetOfContext(this.scopes, ctx));
    const scope = await this.scopes.resolve(ctx);
    const status = await this.switches.evaluate(scope, parseAt(q.at));
    return {
      scope: { chain: scope.chain, countryCode: scope.countryCode },
      modules: MODULES.map((def) => ({ ...def, status: status.get(def.id), dependents: this.switches.dependentsOf(def.id) })),
    };
  }

  @Post(':id')
  async set(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Body()
    body: {
      scopeLevel: ScopeLevel;
      scopeId: string;
      state: ModuleState | null;
      reason: string;
      timeWindow?: TimeWindow | null;
      effectiveFrom?: string;
    },
  ) {
    assertCan(p, 'switches.EDIT', await targetOfScope(this.scopes, body.scopeLevel, body.scopeId));
    return this.switches.setModule({ ...body, moduleId: id }, { id: p.userId, ip: p.ip });
  }
}
