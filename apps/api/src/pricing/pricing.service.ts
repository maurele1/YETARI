import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import { Prisma, type PriceChange } from '../generated/prisma/client';
import type { ScopeLevel } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import type { RuleDefinition, TimeWindow } from '../rules/registry';
import { normaliseTimeWindow, RuleValidationError, windowMatches } from '../rules/rule-values';
import { RulesService, type Actor } from '../rules/rules.service';
import { maxChangeBps, normalisePriceValue } from './price-values';
import { priceChain, PriceScopeService, type PriceContext } from './price-scope';
import { ANY_SERVICE, getPriceType, PRICE_TYPES, type PriceTypeDefinition, type PriceValue } from './registry';

/** Admin list page size (display limit, not a business rule). */
const PAGE_SIZE = 200; // not-a-rule: admin list page size

export type PriceSource =
  | { kind: 'default' }
  | { kind: 'override'; changeId: string; version: number; level: ScopeLevel; scopeId: string; service: string; windowKey: string };

export interface ResolvedPrice {
  key: string;
  value: PriceValue | null;
  source: PriceSource;
}

export interface PriceChangeInput {
  priceType: string;
  scopeLevel: ScopeLevel;
  scopeId: string;
  service?: string;
  /** null clears the override (inherit from the parent scope / default). */
  value: unknown;
  timeWindow?: TimeWindow | null;
  effectiveFrom?: string | Date;
  effectiveTo?: string | Date | null;
  reason: string;
  /** The person confirmed a value outside the guard range (§16.38 guards). */
  confirmGuard?: boolean;
}

/** A version that is not saved yet, used by the simulator ("what if"). */
export type CandidateChange = Pick<PriceChange, 'priceType' | 'scopeLevel' | 'scopeId' | 'service' | 'windowKey' | 'timeWindow' | 'value' | 'effectiveTo'> & {
  id: string;
  version: number;
  createdAt: Date;
};

const streamId = (c: Pick<PriceChange, 'priceType' | 'scopeLevel' | 'scopeId' | 'service' | 'windowKey'>) =>
  `${c.priceType}|${c.scopeLevel}|${c.scopeId}|${c.service}|${c.windowKey}`;

export function priceTypeOrThrow(key: string): PriceTypeDefinition {
  const def = getPriceType(key);
  if (!def) throw notFound('PRICE_TYPE_UNKNOWN');
  return def;
}

function timeWindowOf(def: PriceTypeDefinition, w: unknown) {
  try {
    return normaliseTimeWindow({ key: def.key, allowTimeWindows: def.allowTimeWindows } as RuleDefinition, w);
  } catch (e) {
    if (e instanceof RuleValidationError) throw badRequest('TIME_WINDOW_INVALID');
    throw e;
  }
}

function dateOf(v: string | Date | null | undefined, fallback: Date | null): Date | null {
  if (v === undefined || v === null || v === '') return fallback;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw badRequest('DATE_INVALID');
  return d;
}

/**
 * Pricing center engine (§16.38): scoped prices (branch → merchant → merchant
 * type → zone → city → country), per service, with time rules, effective
 * dates, versions, guards, second approval above a threshold, rollback and
 * audit. Prices are never retroactive: quotes record the versions they used.
 */
@Injectable()
export class PricingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: PriceScopeService,
    private readonly rules: RulesService,
    private readonly audit: AuditService,
  ) {}

  registry(): readonly PriceTypeDefinition[] {
    return PRICE_TYPES;
  }

  /**
   * Resolves several price types at a context. `candidates` (simulator) act as
   * the newest version of their stream without being saved.
   */
  async resolveMany(keys: readonly string[], ctx: PriceContext, at: Date = new Date(), candidates: readonly CandidateChange[] = []): Promise<Map<string, ResolvedPrice>> {
    const defs = keys.map(priceTypeOrThrow);
    const chain = priceChain(ctx);
    const timeZone = await this.scopes.timeZoneFor(ctx);
    const rows = await this.prisma.priceChange.findMany({
      where: {
        priceType: { in: [...keys] },
        status: 'APPROVED',
        effectiveFrom: { lte: at },
        service: { in: [ctx.service, ANY_SERVICE] },
        OR: chain.map((s) => ({ scopeLevel: s.level, scopeId: s.id })),
      },
      orderBy: [{ version: 'desc' }],
    });
    const latest = new Map<string, CandidateChange>();
    for (const c of candidates) latest.set(streamId(c), c);
    for (const row of rows) {
      const id = streamId(row);
      if (!latest.has(id)) latest.set(id, row);
    }
    const active = [...latest.values()].filter((r) => r.value !== null && (!r.effectiveTo || r.effectiveTo > at));
    const out = new Map<string, ResolvedPrice>();
    for (const def of defs) {
      out.set(def.key, this.pick(def, active.filter((r) => r.priceType === def.key), chain, ctx.service, at, timeZone));
    }
    return out;
  }

  async resolve(key: string, ctx: PriceContext, at?: Date): Promise<ResolvedPrice> {
    return (await this.resolveMany([key], ctx, at)).get(key) as ResolvedPrice;
  }

  private pick(def: PriceTypeDefinition, rows: CandidateChange[], chain: ReturnType<typeof priceChain>, service: string, at: Date, timeZone: string): ResolvedPrice {
    for (const s of chain) {
      for (const svc of [service, ANY_SERVICE]) {
        const here = rows.filter((r) => r.scopeLevel === s.level && r.scopeId === s.id && r.service === svc);
        const windowed = here
          .filter((r) => r.timeWindow && windowMatches(r.timeWindow as unknown as TimeWindow, at, timeZone))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        const chosen = windowed[0] ?? here.find((r) => r.windowKey === '');
        if (chosen) {
          return {
            key: def.key,
            value: chosen.value as PriceValue,
            source: { kind: 'override', changeId: chosen.id, version: chosen.version, level: chosen.scopeLevel, scopeId: chosen.scopeId, service: chosen.service, windowKey: chosen.windowKey },
          };
        }
      }
    }
    return { key: def.key, value: def.default, source: { kind: 'default' } };
  }

  /** Validates a change request and returns what would be stored (used by change() and the simulator). */
  async prepare(input: PriceChangeInput) {
    const def = priceTypeOrThrow(input.priceType);
    const reason = (input.reason ?? '').trim();
    if (!reason) throw badRequest('REASON_REQUIRED');
    if (!def.scopes.includes(input.scopeLevel)) throw badRequest('SCOPE_NOT_ALLOWED');
    const service = input.service ?? ANY_SERVICE;
    if (service !== ANY_SERVICE && !def.services.includes(service)) throw badRequest('SERVICE_NOT_ALLOWED');
    const scope = await this.scopes.describe(input.scopeLevel, input.scopeId);
    let value: PriceValue | null = null;
    let outsideGuard: string[] = [];
    if (input.value !== null) ({ value, outsideGuard } = normalisePriceValue(def, input.value));
    if (outsideGuard.length > 0 && !input.confirmGuard) throw badRequest('PRICE_OUTSIDE_GUARD', { fields: outsideGuard });
    const tw = timeWindowOf(def, input.timeWindow);
    const now = new Date();
    const effectiveFrom = dateOf(input.effectiveFrom, now) as Date;
    const effectiveTo = dateOf(input.effectiveTo, null);
    if (effectiveTo && effectiveTo <= effectiveFrom) throw badRequest('DATE_INVALID');
    const stream = { priceType: def.key, scopeLevel: input.scopeLevel, scopeId: input.scopeId, service, windowKey: tw.windowKey };
    return { def, reason, scope, value, outsideGuard, tw, effectiveFrom, effectiveTo, stream };
  }

  /** Creates a new version, or a pending change when a second approval is required. */
  async change(input: PriceChangeInput, actor: Actor): Promise<PriceChange & { needsApproval: boolean; changeBps: number }> {
    const p = await this.prepare(input);
    const before = await this.resolve(p.def.key, { ...p.scope.context, service: p.stream.service });
    const threshold = (await this.rules.get('money.pricing.approvalThresholdBps', { countryCode: p.scope.countryCode })).value as number;
    const changeBps = maxChangeBps(p.def, before.value, p.value);
    const needsApproval = p.def.alwaysSecondApproval || changeBps > threshold;
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${streamId(p.stream)}))`;
      const pending = await tx.priceChange.findFirst({ where: { ...p.stream, status: 'PENDING_APPROVAL' } });
      if (pending) throw conflict('PRICE_CHANGE_PENDING');
      const last = await tx.priceChange.aggregate({ where: p.stream, _max: { version: true } });
      const row = await tx.priceChange.create({
        data: {
          ...p.stream,
          timeWindow: p.tw.window ? (p.tw.window as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          value: p.value === null ? Prisma.DbNull : (p.value as Prisma.InputJsonValue),
          currency: p.scope.currency,
          version: (last._max.version ?? 0) + 1,
          status: needsApproval ? 'PENDING_APPROVAL' : 'APPROVED',
          effectiveFrom: p.effectiveFrom,
          effectiveTo: p.effectiveTo,
          reason: p.reason,
          createdBy: actor.id,
          guardOverride: p.outsideGuard.length > 0,
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: needsApproval ? 'price.change_requested' : 'price.changed',
          targetType: 'price',
          targetId: streamId(p.stream),
          before: { value: before.value, source: before.source },
          after: { version: row.version, value: p.value, effectiveFrom: p.effectiveFrom, effectiveTo: p.effectiveTo, timeWindow: p.tw.window, changeBps, guardOverride: row.guardOverride },
          reason: p.reason,
          ip: actor.ip,
        },
        tx,
      );
      return row;
    });
    return { ...created, needsApproval, changeBps };
  }

  approve(id: string, actor: Actor, reason: string) {
    return this.decide(id, actor, reason, 'APPROVED');
  }

  reject(id: string, actor: Actor, reason: string) {
    return this.decide(id, actor, reason, 'REJECTED');
  }

  private async decide(id: string, actor: Actor, reason: string, decision: 'APPROVED' | 'REJECTED') {
    if (!reason?.trim()) throw badRequest('REASON_REQUIRED');
    return this.prisma.$transaction(async (tx) => {
      const change = await tx.priceChange.findUnique({ where: { id } });
      if (!change) throw notFound('PRICE_CHANGE_NOT_FOUND');
      if (change.status !== 'PENDING_APPROVAL') throw conflict('ALREADY_DECIDED');
      if (change.createdBy === actor.id) throw forbidden('SECOND_PERSON_REQUIRED');
      const now = new Date();
      const updated = await tx.priceChange.update({
        where: { id },
        data: { status: decision, decidedBy: actor.id, decidedAt: now, effectiveFrom: change.effectiveFrom < now ? now : change.effectiveFrom },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: decision === 'APPROVED' ? 'price.change_approved' : 'price.change_rejected',
          targetType: 'price',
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

  /** One-click rollback: restores an earlier approved version as a new version (audited, §16.38). */
  async rollback(id: string, actor: Actor, reason: string) {
    if (!reason?.trim()) throw badRequest('REASON_REQUIRED');
    const target = await this.prisma.priceChange.findUnique({ where: { id } });
    if (!target) throw notFound('PRICE_CHANGE_NOT_FOUND');
    if (target.status !== 'APPROVED') throw badRequest('ONLY_APPROVED_CAN_BE_RESTORED');
    const def = priceTypeOrThrow(target.priceType);
    if (target.value !== null) normalisePriceValue(def, target.value); // still valid under today's limits
    const stream = { priceType: target.priceType, scopeLevel: target.scopeLevel, scopeId: target.scopeId, service: target.service, windowKey: target.windowKey };
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${streamId(stream)}))`;
      if (await tx.priceChange.findFirst({ where: { ...stream, status: 'PENDING_APPROVAL' } })) throw conflict('PRICE_CHANGE_PENDING');
      const current = await tx.priceChange.findFirst({ where: { ...stream, status: 'APPROVED' }, orderBy: { version: 'desc' } });
      const last = await tx.priceChange.aggregate({ where: stream, _max: { version: true } });
      const created = await tx.priceChange.create({
        data: {
          ...stream,
          timeWindow: target.timeWindow === null ? Prisma.DbNull : (target.timeWindow as Prisma.InputJsonValue),
          value: target.value === null ? Prisma.DbNull : (target.value as Prisma.InputJsonValue),
          currency: target.currency,
          version: (last._max.version ?? 0) + 1,
          status: 'APPROVED',
          effectiveFrom: new Date(),
          effectiveTo: null,
          reason: reason.trim(),
          createdBy: actor.id,
          rollbackOfId: target.id,
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'price.rolled_back',
          targetType: 'price',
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

  history(priceType: string, take = PAGE_SIZE) {
    priceTypeOrThrow(priceType);
    return this.prisma.priceChange.findMany({ where: { priceType }, orderBy: [{ createdAt: 'desc' }], take });
  }

  pending(take = PAGE_SIZE) {
    return this.prisma.priceChange.findMany({ where: { status: 'PENDING_APPROVAL' }, orderBy: { createdAt: 'asc' }, take });
  }

  findChange(id: string) {
    return this.prisma.priceChange.findUnique({ where: { id } });
  }
}
