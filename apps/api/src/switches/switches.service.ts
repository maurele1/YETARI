import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  APP_MODULES,
  MODULES,
  moduleById,
  moduleRuleKey,
  RULES,
  type AppName,
  type ModuleState,
  type TimeWindow,
} from '../rules/registry';
import { RulesService, type Actor, type ResolvedRule } from '../rules/rules.service';
import { ScopeService, type ResolvedScope, type ScopeContext } from '../rules/scope.service';
import type { ScopeLevel } from '../rules/registry';

export interface ModuleStatus {
  id: string;
  state: ModuleState;
  /** Accepting new work: own state ON and every dependency available. */
  available: boolean;
  /** DRAIN: no new work, in-progress work continues to completion. */
  draining: boolean;
  /** Dependencies that make this module unavailable although its own state may be ON. */
  blockedBy: string[];
  source: ResolvedRule['source'];
}

export interface SwitchesSnapshot {
  scope: { countryCode: string | null; chain: { level: ScopeLevel; id: string }[] };
  generatedAt: string;
  modules: Record<string, Omit<ModuleStatus, 'id' | 'source'>>;
  flags: Record<string, boolean>;
  apps: Record<AppName, { available: boolean; notice: unknown }>;
}

const FLAG_KEYS = RULES.filter((r) => r.key.startsWith('flag.')).map((r) => r.key);
const NOTICE_KEYS = Object.keys(APP_MODULES).map((app) => `app.${app}.maintenanceNotice`);

/**
 * Module switches (§16.52): states come from the Rules center, availability
 * also requires every dependency to be available. Apps read the snapshot from
 * the public endpoint, so no app update is needed to hide a section.
 */
@Injectable()
export class SwitchesService {
  constructor(
    private readonly rules: RulesService,
    private readonly scopes: ScopeService,
  ) {}

  async evaluate(scope: ResolvedScope, at: Date = new Date()): Promise<Map<string, ModuleStatus>> {
    const resolved = await this.rules.resolveMany(
      MODULES.map((m) => moduleRuleKey(m.id)),
      scope,
      at,
    );
    const stateOf = new Map(MODULES.map((m, i) => [m.id, resolved[i] as ResolvedRule]));
    const memo = new Map<string, ModuleStatus>();
    const visit = (id: string, path: string[]): ModuleStatus => {
      const cached = memo.get(id);
      if (cached) return cached;
      if (path.includes(id)) throw new Error(`Module dependency cycle: ${[...path, id].join(' → ')}`);
      const def = moduleById.get(id);
      const rule = stateOf.get(id);
      if (!def || !rule) throw new Error(`Unknown module ${id}`);
      const state = rule.value as ModuleState;
      const blockedBy = def.dependsOn.filter((d) => !visit(d, [...path, id]).available);
      for (const group of def.dependsOnAnyOf ?? []) {
        if (!group.some((d) => visit(d, [...path, id]).available)) blockedBy.push(group.join('|'));
      }
      const status: ModuleStatus = {
        id,
        state,
        available: state === 'ON' && blockedBy.length === 0,
        draining: state === 'DRAIN',
        blockedBy,
        source: rule.source,
      };
      memo.set(id, status);
      return status;
    };
    for (const mod of MODULES) visit(mod.id, []);
    return memo;
  }

  async snapshot(ctx: ScopeContext, at: Date = new Date()): Promise<SwitchesSnapshot> {
    const scope = await this.scopes.resolve(ctx);
    const [modules, flags, notices] = await Promise.all([
      this.evaluate(scope, at),
      this.rules.resolveMany(FLAG_KEYS, scope, at),
      this.rules.resolveMany(NOTICE_KEYS, scope, at),
    ]);
    const apps = Object.fromEntries(
      (Object.entries(APP_MODULES) as [AppName, string][]).map(([app, moduleId], i) => {
        const available = modules.get(moduleId)?.available ?? false;
        return [app, { available, notice: available ? null : (notices[i]?.value ?? null) }];
      }),
    ) as SwitchesSnapshot['apps'];
    return {
      scope: { countryCode: scope.countryCode, chain: scope.chain },
      generatedAt: at.toISOString(),
      modules: Object.fromEntries(
        [...modules.values()].map(({ id, state, available, draining, blockedBy }) => [
          id,
          { state, available, draining, blockedBy },
        ]),
      ),
      flags: Object.fromEntries(FLAG_KEYS.map((k, i) => [k.slice('flag.'.length), flags[i]?.value === true])),
      apps,
    };
  }

  /** Modules that (transitively) depend on `id`. */
  dependentsOf(id: string): string[] {
    const out = new Set<string>();
    const walk = (target: string) => {
      for (const m of MODULES) {
        const deps = [...m.dependsOn, ...(m.dependsOnAnyOf ?? []).flat()];
        if (deps.includes(target) && !out.has(m.id)) {
          out.add(m.id);
          walk(m.id);
        }
      }
    };
    walk(id);
    return [...out];
  }

  /**
   * Switches a module at a scope. Turning ON is blocked while a dependency is
   * unavailable there; turning OFF/DRAIN returns the dependents that become
   * unavailable as warnings. In-progress work is never cancelled by a switch.
   */
  async setModule(
    input: {
      moduleId: string;
      scopeLevel: ScopeLevel;
      scopeId: string;
      state: ModuleState | null;
      reason: string;
      timeWindow?: TimeWindow | null;
      effectiveFrom?: string;
    },
    actor: Actor,
  ) {
    const def = moduleById.get(input.moduleId);
    if (!def) throw new NotFoundException(`Unknown module ${input.moduleId}`);
    const scope = await this.scopes.resolve(await this.scopes.contextFor(input.scopeLevel, input.scopeId));
    const before = await this.evaluate(scope);

    if (input.state === 'ON') {
      const missing = def.dependsOn.filter((d) => !before.get(d)?.available);
      for (const group of def.dependsOnAnyOf ?? []) {
        if (!group.some((d) => before.get(d)?.available)) missing.push(group.join(' | '));
      }
      if (missing.length > 0) {
        throw new ConflictException({
          message: `Cannot switch on ${def.name.en}: dependencies off here: ${missing.join(', ')}`,
          missingDependencies: missing,
        });
      }
    }
    const affectedDependents =
      input.state === 'OFF' || input.state === 'DRAIN'
        ? this.dependentsOf(def.id).filter((d) => before.get(d)?.available)
        : [];

    const change = await this.rules.change(
      {
        key: moduleRuleKey(def.id),
        scopeLevel: input.scopeLevel,
        scopeId: input.scopeId,
        value: input.state,
        timeWindow: input.timeWindow ?? null,
        effectiveFrom: input.effectiveFrom,
        reason: input.reason,
      },
      actor,
    );
    return { change, affectedDependents };
  }
}
