import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { CurrentPrincipal, RequirePermission } from '../auth/decorators';
import { assertCan, can, type Principal } from '../auth/principal';
import { MatrixImportBody, MatrixSaveBody, PriceChangeBody, ReasonBody, SimulateBody } from '../contracts/admin-schemas';
import { notFound, parse } from '../common/errors';
import { parseAt } from '../common/query';
import { PrismaService } from '../prisma/prisma.service';
import { MatrixService } from './matrix.service';
import type { ScopeLevel } from '../generated/prisma/enums';
import { PriceScopeService } from './price-scope';
import { PricingService, priceTypeOrThrow } from './pricing.service';
import { ANY_SERVICE, MATRIX_PERMISSION, MATRIX_SERVICES, PRICE_GROUPS, PRICE_TYPES, PRICING_MODES } from './registry';
import { SimulatorService } from './simulator.service';

const APPROVE = 'pricing.APPROVE';

/**
 * Admin Pricing center (§16.38). Viewing needs pricing.VIEW in the scope;
 * changing needs the price type's permission there; approving needs
 * pricing.APPROVE and a different person. Every write is audited with a reason.
 */
@Controller('v1/admin/pricing')
@RequirePermission('pricing.VIEW')
export class PricingController {
  constructor(
    private readonly pricing: PricingService,
    private readonly matrix: MatrixService,
    private readonly scopes: PriceScopeService,
    private readonly simulator: SimulatorService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('registry')
  registry() {
    const types = PRICE_TYPES.map((t) => ({
      ...t,
      fields: t.fields.map((f) => JSON.parse(JSON.stringify(f, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))) as Record<string, unknown>),
    }));
    return { groups: PRICE_GROUPS, types, modes: PRICING_MODES, matrixServices: MATRIX_SERVICES, anyService: ANY_SERVICE };
  }

  /** A price type at a place: value in force (with source), full version history, audit. */
  @Get('types/:key')
  async detail(
    @CurrentPrincipal() p: Principal,
    @Param('key') key: string,
    @Query() q: { level?: string; scopeId?: string; service?: string; at?: string },
  ) {
    const definition = priceTypeOrThrow(key);
    const level = (q.level ?? 'COUNTRY') as ScopeLevel;
    const scope = await this.scopes.describe(level, q.scopeId ?? '');
    assertCan(p, 'pricing.VIEW', scope.target);
    const service = q.service ?? ANY_SERVICE;
    const [resolved, history, audit] = await Promise.all([
      this.pricing.resolve(key, { ...scope.context, service: service === ANY_SERVICE ? (definition.services[0] as string) : service }, parseAt(q.at)),
      this.pricing.history(key),
      this.audit.listForTargetPrefix('price', `${key}|`),
    ]);
    const visible = [];
    for (const c of history) if (can(p, 'pricing.VIEW', (await this.scopes.describe(c.scopeLevel, c.scopeId).catch(() => null))?.target ?? {})) visible.push(c);
    return {
      definition: this.registry().types.find((t) => t.key === key),
      scope: { level, scopeId: q.scopeId, currency: scope.currency },
      resolved,
      history: visible,
      audit: can(p, 'audit.VIEW', {}) ? audit : [],
      canEdit: can(p, definition.permission, scope.target),
      canApprove: can(p, APPROVE, scope.target),
    };
  }

  @Post('types/:key/changes')
  async change(@CurrentPrincipal() p: Principal, @Param('key') key: string, @Body() body: unknown) {
    const def = priceTypeOrThrow(key);
    const input = parse(PriceChangeBody, body);
    const scope = await this.scopes.describe(input.scopeLevel, input.scopeId);
    assertCan(p, def.permission, scope.target);
    return this.pricing.change({ ...input, priceType: key }, { id: p.userId, ip: p.ip });
  }

  @Get('pending')
  async pending(@CurrentPrincipal() p: Principal) {
    const [prices, matrices] = await Promise.all([
      this.pricing.pending(),
      this.prisma.priceMatrixVersion.findMany({ where: { status: 'PENDING_APPROVAL' }, include: { _count: { select: { cells: true } } }, orderBy: { createdAt: 'asc' } }),
    ]);
    const visiblePrices = [];
    for (const c of prices) if (can(p, 'pricing.VIEW', (await this.scopes.describe(c.scopeLevel, c.scopeId)).target)) visiblePrices.push(c);
    const visibleMatrices = [];
    for (const m of matrices) if (can(p, 'pricing.VIEW', (await this.scopes.describe('CITY', m.cityId)).target)) visibleMatrices.push(m);
    return { prices: visiblePrices, matrices: visibleMatrices };
  }

  private async changeTarget(id: string) {
    const c = await this.pricing.findChange(id);
    if (!c) throw notFound('PRICE_CHANGE_NOT_FOUND');
    return { change: c, target: (await this.scopes.describe(c.scopeLevel, c.scopeId)).target };
  }

  @Post('changes/:id/approve')
  async approve(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { target } = await this.changeTarget(id);
    assertCan(p, APPROVE, target);
    return this.pricing.approve(id, { id: p.userId, ip: p.ip }, parse(ReasonBody, body).reason);
  }

  @Post('changes/:id/reject')
  async reject(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { target } = await this.changeTarget(id);
    assertCan(p, APPROVE, target);
    return this.pricing.reject(id, { id: p.userId, ip: p.ip }, parse(ReasonBody, body).reason);
  }

  @Post('changes/:id/rollback')
  async rollback(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { change, target } = await this.changeTarget(id);
    assertCan(p, priceTypeOrThrow(change.priceType).permission, target);
    return this.pricing.rollback(id, { id: p.userId, ip: p.ip }, parse(ReasonBody, body).reason);
  }

  /** Example quotes before/after a proposed change, and how many zones/stores it reaches. Saves nothing. */
  @Post('simulate')
  async simulate(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const input = parse(SimulateBody, body);
    const scope = await this.scopes.describe(input.change.scopeLevel, input.change.scopeId);
    assertCan(p, 'pricing.VIEW', scope.target);
    return this.simulator.simulate({ ...input.change, priceType: input.priceType }, input.samples);
  }

  // ───────────── Neighbourhood matrix (§16.16) ─────────────

  private async cityTarget(cityId: string) {
    return (await this.scopes.describe('CITY', cityId)).target;
  }

  @Get('matrix/:cityId/:service')
  async grid(@CurrentPrincipal() p: Principal, @Param('cityId', new ParseUUIDPipe()) cityId: string, @Param('service') service: string) {
    const target = await this.cityTarget(cityId);
    assertCan(p, 'pricing.VIEW', target);
    const g = await this.matrix.grid(cityId, service);
    const cells = (v: { cells: Array<{ originZoneId: string; destinationZoneId: string; amountMinor: bigint }> } | null) =>
      v?.cells.map((c) => ({ originZoneId: c.originZoneId, destinationZoneId: c.destinationZoneId, amountMinor: c.amountMinor.toString() })) ?? [];
    return {
      zones: g.zones,
      current: g.current ? { id: g.current.id, version: g.current.version, effectiveFrom: g.current.effectiveFrom, cells: cells(g.current) } : null,
      pending: g.pending ? { id: g.pending.id, version: g.pending.version, createdBy: g.pending.createdBy, reason: g.pending.reason, cells: cells(g.pending) } : null,
      history: g.history,
      missing: g.missing,
      canEdit: can(p, MATRIX_PERMISSION, target),
      canApprove: can(p, APPROVE, target),
    };
  }

  @Put('matrix/:cityId/:service')
  async save(@CurrentPrincipal() p: Principal, @Param('cityId', new ParseUUIDPipe()) cityId: string, @Param('service') service: string, @Body() body: unknown) {
    assertCan(p, MATRIX_PERMISSION, await this.cityTarget(cityId));
    const input = parse(MatrixSaveBody, body);
    return this.matrix.saveVersion({ cityId, service, ...input }, { id: p.userId, ip: p.ip });
  }

  @Get('matrix/:cityId/:service/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(@CurrentPrincipal() p: Principal, @Param('cityId', new ParseUUIDPipe()) cityId: string, @Param('service') service: string) {
    assertCan(p, 'pricing.VIEW', await this.cityTarget(cityId));
    return this.matrix.exportCsv(cityId, service);
  }

  @Post('matrix/:cityId/:service/import/preview')
  async preview(@CurrentPrincipal() p: Principal, @Param('cityId', new ParseUUIDPipe()) cityId: string, @Param('service') service: string, @Body() body: unknown) {
    assertCan(p, MATRIX_PERMISSION, await this.cityTarget(cityId));
    const input = parse(MatrixImportBody, body);
    const r = await this.matrix.previewCsv(cityId, service, input.csv, input.mode);
    return { rows: r.rows, errors: r.errors, cellCount: r.cells.length };
  }

  /** Applies an import only when the preview has no errors (§16.38 bulk with validation preview). */
  @Post('matrix/:cityId/:service/import')
  async importCsv(@CurrentPrincipal() p: Principal, @Param('cityId', new ParseUUIDPipe()) cityId: string, @Param('service') service: string, @Body() body: unknown) {
    assertCan(p, MATRIX_PERMISSION, await this.cityTarget(cityId));
    const input = parse(MatrixImportBody, body);
    const r = await this.matrix.previewCsv(cityId, service, input.csv, input.mode);
    if (r.errors > 0) return { saved: false, rows: r.rows, errors: r.errors };
    const v = await this.matrix.saveVersion({ cityId, service, cells: r.cells, reason: input.reason ?? '', effectiveFrom: input.effectiveFrom, confirmGuard: input.confirmGuard }, { id: p.userId, ip: p.ip });
    return { saved: true, version: v };
  }

  private async matrixTarget(id: string) {
    const v = await this.prisma.priceMatrixVersion.findUnique({ where: { id }, select: { cityId: true } });
    if (!v) throw notFound('PRICE_CHANGE_NOT_FOUND');
    return this.cityTarget(v.cityId);
  }

  @Post('matrix-versions/:id/approve')
  async approveMatrix(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    assertCan(p, APPROVE, await this.matrixTarget(id));
    return this.matrix.decide(id, { id: p.userId, ip: p.ip }, parse(ReasonBody, body).reason, 'APPROVED');
  }

  @Post('matrix-versions/:id/reject')
  async rejectMatrix(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    assertCan(p, APPROVE, await this.matrixTarget(id));
    return this.matrix.decide(id, { id: p.userId, ip: p.ip }, parse(ReasonBody, body).reason, 'REJECTED');
  }

  @Post('matrix-versions/:id/rollback')
  async rollbackMatrix(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    assertCan(p, MATRIX_PERMISSION, await this.matrixTarget(id));
    return this.matrix.rollback(id, { id: p.userId, ip: p.ip }, parse(ReasonBody, body).reason);
  }
}
