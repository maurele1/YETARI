import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type RuleChange } from '../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { getRuleDefinition as getDefinition, RULES, UnregisteredRuleError, type RuleDefinition, type ScopeLevel, type TimeWindow } from './registry';
import { assertScopeAllowed, normaliseTimeWindow, RuleValidationError, validateRuleValue, windowMatches } from './rule-values';
import { ScopeService, type ResolvedScope, type ScopeContext } from './scope.service';

/** Admin list page size (display limit, not a business rule). */
const PAGE_SIZE = 200; // not-a-rule: admin list page size

export interface Actor {
  id: string;
  ip?: string | null;
}

export type RuleSource =
  | { kind: 'default' }
  | {
      kind: 'override';
      level: ScopeLevel;
      scopeId: string;
      version: number;
      changeId: string;
      timeWindow: TimeWindow | null;
    };

export interface ResolvedRule {
  key: string;
  /** For money rules: { amountMinor, currency } in the scope's currency. */
  value: unknown;
  source: RuleSource;
}

export interface ChangeRequest {
  key: string;
  scopeLevel: ScopeLevel;
  scopeId: string;
  /** null clears the override (inherit from the parent scope / default). */
  value: unknown;
  timeWindow?: TimeWindow | null;
  /** Future date = scheduled change. Defaults to now. */
  effectiveFrom?: string | Date;
  reason: string;
}

const streamId = (c: Pick<RuleChange, 'key' | 'scopeLevel' | 'scopeId' | 'windowKey'>) =>
  `${c.key}|${c.scopeLevel}|${c.scopeId}|${c.windowKey}`;

/**
 * Rules center (§16.39): scoped resolution with time rules, versions,
 * effective dates, second approval, rollback and audit. Module switches and
 * feature flags are rules too (§16.52).
 */
@Injectable()
export class RulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: ScopeService,
    private readonly audit: AuditService,
  ) {}

  registry(): readonly RuleDefinition[] {
    return RULES;
  }

  definition(key: string): RuleDefinition {
    return getRuleDefinition(key);
  }

  async get(key: string, ctx: ScopeContext = {}, at: Date = new Date()): Promise<ResolvedRule> {
    const scope = await this.scopes.resolve(ctx);
    const [resolved] = await this.resolveMany([key], scope, at);
    if (!resolved) throw new Error(`Rule ${key} did not resolve`);
    return resolved;
  }

  /** Resolves many keys in one query for an already-resolved scope. */
  /** Several rule values for one place at once, by key. */
  async values<T extends Record<string, unknown>>(keys: readonly (keyof T & string)[], ctx: ScopeContext = {}, at: Date = new Date()): Promise<T> {
    const resolved = await this.resolveMany(keys, await this.scopes.resolve(ctx), at);
    return Object.fromEntries(resolved.map((r, i) => [keys[i], r.value])) as T;
  }

  async resolveMany(keys: readonly string[], scope: ResolvedScope, at: Date = new Date()): Promise<ResolvedRule[]> {
    const defs = keys.map((k) => getRuleDefinition(k));
    const rows = await this.prisma.ruleChange.findMany({
      where: {
        key: { in: [...keys] },
        status: 'APPROVED',
        effectiveFrom: { lte: at },
        OR: scope.chain.map((s) => ({ scopeLevel: s.level, scopeId: s.id })),
      },
      orderBy: [{ version: 'desc' }],
    });
    // Newest approved, effective version per stream.
    const latest = new Map<string, RuleChange>();
    for (const row of rows) {
      const id = streamId(row);
      if (!latest.has(id)) latest.set(id, row);
    }
    return defs.map((def) => this.pick(def, [...latest.values()].filter((r) => r.key === def.key), scope, at));
  }

  private pick(def: RuleDefinition, streams: RuleChange[], scope: ResolvedScope, at: Date): ResolvedRule {
    for (const s of scope.chain) {
      const here = streams.filter((r) => r.scopeLevel === s.level && r.scopeId === s.id && r.value !== null);
      const windowed = here
        .filter((r) => r.timeWindow && windowMatches(r.timeWindow as unknown as TimeWindow, at, scope.timeZone))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const chosen = windowed[0] ?? here.find((r) => r.windowKey === '');
      if (chosen) {
        return {
          key: def.key,
          value: this.present(def, chosen.value, scope),
          source: {
            kind: 'override',
            level: chosen.scopeLevel,
            scopeId: chosen.scopeId,
            version: chosen.version,
            changeId: chosen.id,
            timeWindow: (chosen.timeWindow as unknown as TimeWindow | null) ?? null,
          },
        };
      }
    }
    return { key: def.key, value: this.present(def, def.default, scope), source: { kind: 'default' } };
  }

  private present(def: RuleDefinition, value: unknown, scope: ResolvedScope): unknown {
    if (def.type === 'money' && value && typeof value === 'object') {
      return { amountMinor: (value as { amountMinor: string }).amountMinor, currency: scope.currency };
    }
    return value;
  }

  /** Creates a new version (or a pending change when a second approval is required). */
  async change(req: ChangeRequest, actor: Actor): Promise<RuleChange> {
    const def = getRuleDefinition(req.key);
    const reason = (req.reason ?? '').trim();
    if (!reason) throw new BadRequestException('A reason is required for every change (§16.11)');
    try {
      assertScopeAllowed(def, req.scopeLevel);
    } catch (e) {
      throw asBadRequest(e);
    }
    const ctx = await this.scopes.contextFor(req.scopeLevel, req.scopeId);
    const scope = await this.scopes.resolve(ctx);
    if (def.type === 'money' && !scope.currency) {
      throw new BadRequestException(`${def.key} is an amount and must be set for a country, city or zone`);
    }
    let value: unknown;
    let tw: ReturnType<typeof normaliseTimeWindow>;
    try {
      value = validateRuleValue(def, req.value);
      tw = normaliseTimeWindow(def, req.timeWindow);
    } catch (e) {
      throw asBadRequest(e);
    }
    const effectiveFrom = req.effectiveFrom ? new Date(req.effectiveFrom) : new Date();
    if (Number.isNaN(effectiveFrom.getTime())) throw new BadRequestException('Invalid effectiveFrom');

    const stream = { key: def.key, scopeLevel: req.scopeLevel, scopeId: req.scopeId, windowKey: tw.windowKey };
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${streamId(stream)}))`;
      const pending = await tx.ruleChange.findFirst({ where: { ...stream, status: 'PENDING_APPROVAL' } });
      if (pending) {
        throw new ConflictException('A change to this rule and scope is already waiting for approval');
      }
      const previous = await tx.ruleChange.findFirst({
        where: { ...stream, status: 'APPROVED' },
        orderBy: { version: 'desc' },
      });
      const last = await tx.ruleChange.aggregate({ where: stream, _max: { version: true } });
      const status = def.requiresSecondApproval ? 'PENDING_APPROVAL' : 'APPROVED';
      const created = await tx.ruleChange.create({
        data: {
          ...stream,
          timeWindow: tw.window ? (tw.window as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          value: value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue),
          version: (last._max.version ?? 0) + 1,
          status,
          effectiveFrom,
          reason,
          createdBy: actor.id,
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: status === 'APPROVED' ? 'rule.changed' : 'rule.change_requested',
          targetType: 'rule',
          targetId: streamId(stream),
          before: previous ? { version: previous.version, value: previous.value } : { default: def.default },
          after: { version: created.version, value, effectiveFrom, timeWindow: tw.window },
          reason,
          ip: actor.ip,
        },
        tx,
      );
      return created;
    });
  }

  async approve(changeId: string, actor: Actor, reason: string): Promise<RuleChange> {
    return this.decide(changeId, actor, reason, 'APPROVED');
  }

  async reject(changeId: string, actor: Actor, reason: string): Promise<RuleChange> {
    return this.decide(changeId, actor, reason, 'REJECTED');
  }

  private async decide(changeId: string, actor: Actor, reason: string, decision: 'APPROVED' | 'REJECTED') {
    if (!reason?.trim()) throw new BadRequestException('A reason is required');
    return this.prisma.$transaction(async (tx) => {
      const change = await tx.ruleChange.findUnique({ where: { id: changeId } });
      if (!change) throw new NotFoundException('Rule change not found');
      if (change.status !== 'PENDING_APPROVAL') throw new ConflictException('This change has already been decided');
      if (change.createdBy === actor.id) {
        throw new ForbiddenException('A second, different person must approve or reject this change');
      }
      const now = new Date();
      const updated = await tx.ruleChange.update({
        where: { id: changeId },
        data: {
          status: decision,
          decidedBy: actor.id,
          decidedAt: now,
          // An approval never applies retroactively.
          effectiveFrom: change.effectiveFrom < now ? now : change.effectiveFrom,
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: decision === 'APPROVED' ? 'rule.change_approved' : 'rule.change_rejected',
          targetType: 'rule',
          targetId: streamId(change),
          before: { status: change.status, version: change.version },
          after: { status: decision, version: change.version, value: change.value },
          reason: reason.trim(),
          ip: actor.ip,
        },
        tx,
      );
      return updated;
    });
  }

  /** One-click rollback: restores the value of an earlier approved version as a new version. */
  async rollback(changeId: string, actor: Actor, reason: string): Promise<RuleChange> {
    if (!reason?.trim()) throw new BadRequestException('A reason is required');
    const target = await this.prisma.ruleChange.findUnique({ where: { id: changeId } });
    if (!target) throw new NotFoundException('Rule change not found');
    if (target.status !== 'APPROVED') throw new BadRequestException('Only an approved version can be restored');
    const def = getRuleDefinition(target.key);
    // Re-validate against today's registry: ranges may have been tightened since.
    try {
      validateRuleValue(def, target.value);
    } catch (e) {
      throw asBadRequest(e);
    }
    const stream = { key: target.key, scopeLevel: target.scopeLevel, scopeId: target.scopeId, windowKey: target.windowKey };
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${streamId(stream)}))`;
      const pending = await tx.ruleChange.findFirst({ where: { ...stream, status: 'PENDING_APPROVAL' } });
      if (pending) throw new ConflictException('A change to this rule and scope is waiting for approval');
      const current = await tx.ruleChange.findFirst({
        where: { ...stream, status: 'APPROVED' },
        orderBy: { version: 'desc' },
      });
      const last = await tx.ruleChange.aggregate({ where: stream, _max: { version: true } });
      const created = await tx.ruleChange.create({
        data: {
          ...stream,
          timeWindow: target.timeWindow === null ? Prisma.DbNull : (target.timeWindow as Prisma.InputJsonValue),
          value: target.value === null ? Prisma.DbNull : (target.value as Prisma.InputJsonValue),
          version: (last._max.version ?? 0) + 1,
          status: 'APPROVED',
          effectiveFrom: new Date(),
          reason: reason.trim(),
          createdBy: actor.id,
          rollbackOfId: target.id,
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'rule.rolled_back',
          targetType: 'rule',
          targetId: streamId(stream),
          before: current ? { version: current.version, value: current.value } : null,
          after: { version: created.version, value: target.value, restoredVersion: target.version },
          reason: reason.trim(),
          ip: actor.ip,
        },
        tx,
      );
      return created;
    });
  }

  /** Full version history of a rule (all scopes), newest first. */
  history(key: string, take = PAGE_SIZE): Promise<RuleChange[]> {
    getRuleDefinition(key);
    return this.prisma.ruleChange.findMany({ where: { key }, orderBy: [{ createdAt: 'desc' }], take });
  }

  pending(take = PAGE_SIZE): Promise<RuleChange[]> {
    return this.prisma.ruleChange.findMany({ where: { status: 'PENDING_APPROVAL' }, orderBy: { createdAt: 'asc' }, take });
  }
}

/** Registry lookup that answers 404 for unknown keys. */
function getRuleDefinition(key: string): RuleDefinition {
  try {
    return getDefinition(key);
  } catch (e) {
    if (e instanceof UnregisteredRuleError) throw new NotFoundException(e.message);
    throw e;
  }
}

function asBadRequest(e: unknown): Error {
  return e instanceof RuleValidationError ? new BadRequestException(e.message) : (e as Error);
}
