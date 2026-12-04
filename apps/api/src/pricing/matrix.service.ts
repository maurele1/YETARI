import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import type { PriceMatrixVersion } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService, type Actor } from '../rules/rules.service';
import { relativeBps } from './price-values';
import { MATRIX_GUARD_MAX, MATRIX_SERVICES } from './registry';

export interface MatrixCellInput {
  originZoneId: string;
  destinationZoneId: string;
  amountMinor: string | number;
}

export interface MatrixPrice {
  amountMinor: bigint;
  versionId: string;
  version: number;
  /** REVERSE = only B → A is defined and applies both ways. */
  direction: 'EXACT' | 'REVERSE';
}

export interface CsvPreviewRow {
  line: number;
  origin: string;
  destination: string;
  amountMinor: string | null;
  error: string | null;
}

const PAGE_SIZE = 50; // not-a-rule: admin list page size
const CSV_HEADER = 'origin,destination,amountMinor';
const AMOUNT = /^\d+$/;

/**
 * Neighbourhood price matrix (§16.16): origin × destination × service → price,
 * per city. Each save is a full new version (copy-on-write) with effective
 * dates, approval above the threshold, rollback and audit.
 */
@Injectable()
export class MatrixService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
    private readonly audit: AuditService,
  ) {}

  private async cityOf(cityId: string) {
    const city = await this.prisma.city.findUnique({ where: { id: cityId }, select: { id: true, countryCode: true, country: { select: { currency: true } } } });
    if (!city) throw notFound('CITY_NOT_FOUND');
    return city;
  }

  private assertService(service: string) {
    if (!(MATRIX_SERVICES as readonly string[]).includes(service)) throw badRequest('SERVICE_NOT_ALLOWED');
  }

  async neighbourhoods(cityId: string) {
    return this.prisma.zone.findMany({
      where: { cityId, kind: 'NEIGHBOURHOOD', archivedAt: null },
      select: { id: true, slug: true, nameFr: true, nameEn: true },
      orderBy: { slug: 'asc' },
    });
  }

  /** The version in force at `at` (newest approved, started, not ended). */
  async current(cityId: string, service: string, at: Date = new Date()) {
    const v = await this.prisma.priceMatrixVersion.findFirst({
      where: { cityId, service, status: 'APPROVED', effectiveFrom: { lte: at } },
      orderBy: { version: 'desc' },
      include: { cells: true },
    });
    if (!v || (v.effectiveTo && v.effectiveTo <= at)) return null;
    return v;
  }

  async lookup(cityId: string, service: string, originZoneId: string, destinationZoneId: string, at: Date = new Date()): Promise<MatrixPrice | null> {
    const v = await this.current(cityId, service, at);
    if (!v) return null;
    const exact = v.cells.find((c) => c.originZoneId === originZoneId && c.destinationZoneId === destinationZoneId);
    if (exact) return { amountMinor: exact.amountMinor, versionId: v.id, version: v.version, direction: 'EXACT' };
    const reverse = v.cells.find((c) => c.originZoneId === destinationZoneId && c.destinationZoneId === originZoneId);
    if (reverse) return { amountMinor: reverse.amountMinor, versionId: v.id, version: v.version, direction: 'REVERSE' };
    return null;
  }

  /** Grid for the admin: current cells, pairs without a price, pending version. */
  async grid(cityId: string, service: string) {
    this.assertService(service);
    await this.cityOf(cityId);
    const [zones, current, pending, history] = await Promise.all([
      this.neighbourhoods(cityId),
      this.current(cityId, service),
      this.prisma.priceMatrixVersion.findFirst({ where: { cityId, service, status: 'PENDING_APPROVAL' }, include: { cells: true } }),
      this.prisma.priceMatrixVersion.findMany({ where: { cityId, service }, orderBy: { version: 'desc' }, take: PAGE_SIZE }),
    ]);
    const priced = (o: string, d: string) =>
      Boolean(current?.cells.some((c) => (c.originZoneId === o && c.destinationZoneId === d) || (c.originZoneId === d && c.destinationZoneId === o)));
    const missing: Array<{ originZoneId: string; destinationZoneId: string }> = [];
    for (const o of zones) for (const d of zones) if (!priced(o.id, d.id)) missing.push({ originZoneId: o.id, destinationZoneId: d.id });
    return { zones, current, pending, history, missing };
  }

  async saveVersion(
    input: { cityId: string; service: string; cells: MatrixCellInput[]; effectiveFrom?: string; reason: string; confirmGuard?: boolean; rollbackOfId?: string },
    actor: Actor,
  ): Promise<PriceMatrixVersion & { needsApproval: boolean }> {
    this.assertService(input.service);
    const reason = (input.reason ?? '').trim();
    if (!reason) throw badRequest('REASON_REQUIRED');
    const city = await this.cityOf(input.cityId);
    const zones = new Set((await this.neighbourhoods(input.cityId)).map((z) => z.id));
    const seen = new Set<string>();
    const outsideGuard: number[] = [];
    const cells = input.cells.map((c, i) => {
      if (!zones.has(c.originZoneId) || !zones.has(c.destinationZoneId)) throw badRequest('MATRIX_ZONE_INVALID', { index: i });
      const amount = String(c.amountMinor);
      if (!AMOUNT.test(amount)) throw badRequest('PRICE_INVALID', { field: `cells.${i}` });
      const key = `${c.originZoneId}>${c.destinationZoneId}`;
      if (seen.has(key)) throw badRequest('MATRIX_DUPLICATE_PAIR', { index: i });
      seen.add(key);
      const amountMinor = BigInt(amount);
      if (amountMinor > MATRIX_GUARD_MAX) outsideGuard.push(i);
      return { originZoneId: c.originZoneId, destinationZoneId: c.destinationZoneId, amountMinor };
    });
    if (outsideGuard.length > 0 && !input.confirmGuard) throw badRequest('PRICE_OUTSIDE_GUARD', { fields: outsideGuard.map((i) => `cells.${i}`) });
    const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : new Date();
    if (Number.isNaN(effectiveFrom.getTime())) throw badRequest('DATE_INVALID');

    const current = await this.current(input.cityId, input.service);
    const threshold = (await this.rules.get('money.pricing.approvalThresholdBps', { countryCode: city.countryCode })).value as number;
    const changed = (current?.cells ?? [])
      .map((old) => {
        const neu = cells.find((c) => c.originZoneId === old.originZoneId && c.destinationZoneId === old.destinationZoneId);
        return neu ? relativeBps([old.amountMinor], [neu.amountMinor]) : 0;
      })
      .reduce((a, b) => Math.max(a, b), 0);
    // Restoring an already approved version applies at once, like a price rollback (§16.38).
    const needsApproval = !input.rollbackOfId && changed > threshold;

    const lock = `matrix|${input.cityId}|${input.service}`;
    const version = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lock}))`;
      if (await tx.priceMatrixVersion.findFirst({ where: { cityId: input.cityId, service: input.service, status: 'PENDING_APPROVAL' } })) {
        throw conflict('PRICE_CHANGE_PENDING');
      }
      const last = await tx.priceMatrixVersion.aggregate({ where: { cityId: input.cityId, service: input.service }, _max: { version: true } });
      const v = await tx.priceMatrixVersion.create({
        data: {
          cityId: input.cityId,
          service: input.service,
          currency: city.country.currency,
          version: (last._max.version ?? 0) + 1,
          status: needsApproval ? 'PENDING_APPROVAL' : 'APPROVED',
          effectiveFrom,
          reason,
          createdBy: actor.id,
          rollbackOfId: input.rollbackOfId ?? null,
          cells: { create: cells },
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: input.rollbackOfId ? 'price_matrix.rolled_back' : needsApproval ? 'price_matrix.change_requested' : 'price_matrix.changed',
          targetType: 'price_matrix',
          targetId: lock,
          before: current ? { version: current.version, cells: current.cells.length } : null,
          after: { version: v.version, cells: cells.length, maxChangeBps: changed, effectiveFrom },
          reason,
          ip: actor.ip,
        },
        tx,
      );
      return v;
    });
    return { ...version, needsApproval };
  }

  async decide(id: string, actor: Actor, reason: string, decision: 'APPROVED' | 'REJECTED') {
    if (!reason?.trim()) throw badRequest('REASON_REQUIRED');
    return this.prisma.$transaction(async (tx) => {
      const v = await tx.priceMatrixVersion.findUnique({ where: { id } });
      if (!v) throw notFound('PRICE_CHANGE_NOT_FOUND');
      if (v.status !== 'PENDING_APPROVAL') throw conflict('ALREADY_DECIDED');
      if (v.createdBy === actor.id) throw forbidden('SECOND_PERSON_REQUIRED');
      const now = new Date();
      const updated = await tx.priceMatrixVersion.update({
        where: { id },
        data: { status: decision, decidedBy: actor.id, decidedAt: now, effectiveFrom: v.effectiveFrom < now ? now : v.effectiveFrom },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: decision === 'APPROVED' ? 'price_matrix.change_approved' : 'price_matrix.change_rejected',
          targetType: 'price_matrix',
          targetId: `matrix|${v.cityId}|${v.service}`,
          before: { status: v.status, version: v.version },
          after: { status: decision, version: v.version },
          reason: reason.trim(),
          ip: actor.ip,
        },
        tx,
      );
      return updated;
    });
  }

  /** Restores an earlier approved version's cells as a new version. */
  async rollback(id: string, actor: Actor, reason: string) {
    const target = await this.prisma.priceMatrixVersion.findUnique({ where: { id }, include: { cells: true } });
    if (!target) throw notFound('PRICE_CHANGE_NOT_FOUND');
    if (target.status !== 'APPROVED') throw badRequest('ONLY_APPROVED_CAN_BE_RESTORED');
    const zones = new Set((await this.neighbourhoods(target.cityId)).map((z) => z.id));
    const cells = target.cells.filter((c) => zones.has(c.originZoneId) && zones.has(c.destinationZoneId));
    const saved = await this.saveVersion(
      {
        cityId: target.cityId,
        service: target.service,
        cells: cells.map((c) => ({ originZoneId: c.originZoneId, destinationZoneId: c.destinationZoneId, amountMinor: c.amountMinor.toString() })),
        reason: `${reason ?? ''}`.trim() ? `${reason.trim()} (rollback to v${target.version})` : '',
        confirmGuard: true,
        rollbackOfId: target.id,
      },
      actor,
    );
    return saved;
  }

  /** CSV export with neighbourhood slugs (bulk tools, §16.16). */
  async exportCsv(cityId: string, service: string): Promise<string> {
    this.assertService(service);
    const zones = await this.neighbourhoods(cityId);
    const slug = new Map(zones.map((z) => [z.id, z.slug]));
    const current = await this.current(cityId, service);
    const rows = (current?.cells ?? [])
      .filter((c) => slug.has(c.originZoneId) && slug.has(c.destinationZoneId))
      .map((c) => `${slug.get(c.originZoneId)},${slug.get(c.destinationZoneId)},${c.amountMinor.toString()}`)
      .sort();
    return [CSV_HEADER, ...rows].join('\n') + '\n';
  }

  /**
   * Parses an imported CSV (origin slug, destination slug, amount). Returns a
   * preview with per-line errors; nothing is saved (§16.38 bulk with preview).
   * mode MERGE keeps current cells not in the file; REPLACE uses the file only.
   */
  async previewCsv(cityId: string, service: string, csv: string, mode: 'MERGE' | 'REPLACE') {
    this.assertService(service);
    const zones = await this.neighbourhoods(cityId);
    const bySlug = new Map(zones.map((z) => [z.slug, z.id]));
    const rows: CsvPreviewRow[] = [];
    const lines = csv.replace(/\r/g, '').split('\n');
    lines.forEach((raw, i) => {
      const line = raw.trim();
      if (!line || (i === 0 && line.toLowerCase().replace(/\s/g, '') === CSV_HEADER.toLowerCase())) return;
      const [origin = '', destination = '', amount = ''] = line.split(/[;,]/).map((x) => x.trim());
      let error: string | null = null;
      if (!bySlug.has(origin)) error = 'MATRIX_UNKNOWN_ORIGIN';
      else if (!bySlug.has(destination)) error = 'MATRIX_UNKNOWN_DESTINATION';
      else if (!AMOUNT.test(amount)) error = 'PRICE_INVALID';
      else if (rows.some((r) => !r.error && r.origin === origin && r.destination === destination)) error = 'MATRIX_DUPLICATE_PAIR';
      rows.push({ line: i + 1, origin, destination, amountMinor: error ? null : amount, error });
    });
    const valid = rows.filter((r) => !r.error);
    const cells = new Map<string, MatrixCellInput>();
    if (mode === 'MERGE') {
      for (const c of (await this.current(cityId, service))?.cells ?? []) {
        cells.set(`${c.originZoneId}>${c.destinationZoneId}`, { originZoneId: c.originZoneId, destinationZoneId: c.destinationZoneId, amountMinor: c.amountMinor.toString() });
      }
    }
    for (const r of valid) {
      const o = bySlug.get(r.origin) as string;
      const d = bySlug.get(r.destination) as string;
      cells.set(`${o}>${d}`, { originZoneId: o, destinationZoneId: d, amountMinor: r.amountMinor as string });
    }
    return { rows, errors: rows.filter((r) => r.error).length, cells: [...cells.values()] };
  }
}
