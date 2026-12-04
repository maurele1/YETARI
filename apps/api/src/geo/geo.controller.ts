import { Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { CurrentPrincipal, RequirePermission } from '../auth/decorators';
import { assertCan, can, type Principal } from '../auth/principal';
import { badRequest, conflict, notFound, parse } from '../common/errors';
import { ReasonBody, ZoneCreateBody, ZoneImportBody, ZoneUpdateBody } from '../contracts/admin-schemas';
import { PrismaService } from '../prisma/prisma.service';
import { GeoRepository, type ZoneGeometry } from './geo.repository';

/**
 * Geography for the admin, including the map tools (§16.22): draw and edit
 * operating zones and pricing neighbourhoods, import/export GeoJSON. Every
 * change is audited with a reason (§16.11).
 */
@Controller('v1/admin/geo')
@RequirePermission('geo.VIEW')
export class AdminGeoController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoRepository,
    private readonly audit: AuditService,
  ) {}

  @Get('countries')
  async countries(@CurrentPrincipal() p: Principal) {
    const rows = await this.prisma.country.findMany({
      orderBy: { code: 'asc' },
      include: {
        cities: { orderBy: { slug: 'asc' }, select: { id: true, slug: true, nameFr: true, nameEn: true, enabled: true, timeZone: true } },
        taxes: { orderBy: { code: 'asc' } },
      },
    });
    // Only countries and cities inside the person's scope (§16.25).
    return rows
      .filter((c) => can(p, 'geo.VIEW', { countryCode: c.code }) || c.cities.some((city) => can(p, 'geo.VIEW', { countryCode: c.code, cityId: city.id })))
      .map((c) => ({ ...c, cities: c.cities.filter((city) => can(p, 'geo.VIEW', { countryCode: c.code, cityId: city.id })) }));
  }

  private async city(id: string) {
    const city = await this.prisma.city.findUnique({ where: { id }, select: { id: true, countryCode: true } });
    if (!city) throw new NotFoundException('City not found');
    return { countryCode: city.countryCode, cityId: city.id };
  }

  private async zoneTarget(id: string) {
    const z = await this.prisma.zone.findFirst({ where: { id, archivedAt: null }, select: { id: true, cityId: true, slug: true, nameFr: true, nameEn: true, enabled: true, kind: true } });
    if (!z) throw notFound('ZONE_NOT_FOUND');
    return { zone: z, target: await this.city(z.cityId) };
  }

  @Get('cities/:id/zones')
  async zones(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    assertCan(p, 'geo.VIEW', await this.city(id));
    return this.geo.listZones(id);
  }

  private async assertValid(area: ZoneGeometry) {
    const problem = await this.geo.geometryProblem(area);
    if (problem) throw badRequest('ZONE_GEOMETRY_INVALID', { problem });
  }

  @Post('cities/:id/zones')
  async createZone(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    assertCan(p, 'geo.EDIT', await this.city(id));
    const input = parse(ZoneCreateBody, body);
    await this.assertValid(input.area);
    const exists = await this.prisma.zone.findFirst({ where: { cityId: id, slug: input.slug, archivedAt: null } });
    if (exists) throw conflict('ZONE_SLUG_TAKEN');
    return this.prisma.$transaction(async (tx) => {
      const zone = await this.geo.createZone({ cityId: id, slug: input.slug, nameFr: input.nameFr, nameEn: input.nameEn, kind: input.kind, enabled: input.enabled, area: input.area }, tx);
      await this.audit.record({ actorId: p.userId, action: 'zone.created', targetType: 'zone', targetId: zone.id, after: { ...zone, area: input.area }, reason: input.reason, ip: p.ip }, tx);
      return zone;
    });
  }

  @Patch('zones/:id')
  async updateZone(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { zone, target } = await this.zoneTarget(id);
    assertCan(p, 'geo.EDIT', target);
    const input = parse(ZoneUpdateBody, body);
    if (input.area) await this.assertValid(input.area);
    const before = { ...zone, area: input.area ? await this.geo.zoneArea(id) : undefined };
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.zone.update({
        where: { id },
        data: { ...(input.nameFr ? { nameFr: input.nameFr } : {}), ...(input.nameEn ? { nameEn: input.nameEn } : {}), ...(input.enabled !== undefined ? { enabled: input.enabled } : {}) },
        select: { id: true, cityId: true, slug: true, nameFr: true, nameEn: true, kind: true, enabled: true },
      });
      if (input.area) await this.geo.updateZoneArea(id, input.area, tx);
      await this.audit.record({ actorId: p.userId, action: 'zone.updated', targetType: 'zone', targetId: id, before, after: { ...updated, area: input.area }, reason: input.reason, ip: p.ip }, tx);
      return updated;
    });
  }

  /** Archive: the zone stops matching pins; quotes and orders keep their snapshots. */
  @Delete('zones/:id')
  async archiveZone(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { zone, target } = await this.zoneTarget(id);
    assertCan(p, 'geo.EDIT', target);
    const { reason } = parse(ReasonBody, body);
    await this.prisma.$transaction(async (tx) => {
      await this.geo.archiveZone(id, tx);
      await this.audit.record({ actorId: p.userId, action: 'zone.archived', targetType: 'zone', targetId: id, before: zone, reason, ip: p.ip }, tx);
    });
    return { archived: true };
  }

  @Get('cities/:id/zones/geojson')
  async exportGeoJson(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    assertCan(p, 'geo.VIEW', await this.city(id));
    const zones = await this.geo.listZones(id);
    return {
      type: 'FeatureCollection',
      features: zones.map((z) => ({ type: 'Feature', properties: { slug: z.slug, nameFr: z.nameFr, nameEn: z.nameEn, kind: z.kind, enabled: z.enabled }, geometry: z.area })),
    };
  }

  /** GeoJSON import: creates zones with new slugs and replaces the shape of existing ones. All or nothing. */
  @Post('cities/:id/zones/geojson')
  async importGeoJson(@CurrentPrincipal() p: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    assertCan(p, 'geo.EDIT', await this.city(id));
    const input = parse(ZoneImportBody, body);
    for (const [i, f] of input.featureCollection.features.entries()) {
      const problem = await this.geo.geometryProblem(f.geometry);
      if (problem) throw badRequest('ZONE_GEOMETRY_INVALID', { index: i, problem });
      if (!/^[a-z0-9-]{2,60}$/.test(f.properties.slug)) throw badRequest('VALIDATION', { fields: [`features.${i}.properties.slug`] });
    }
    return this.prisma.$transaction(async (tx) => {
      let created = 0;
      let updated = 0;
      for (const f of input.featureCollection.features) {
        const existing = await tx.zone.findFirst({ where: { cityId: id, slug: f.properties.slug, archivedAt: null } });
        if (existing) {
          await this.geo.updateZoneArea(existing.id, f.geometry, tx);
          updated += 1;
        } else {
          const props = f.properties;
          await this.geo.createZone({ cityId: id, slug: props.slug, nameFr: props.nameFr ?? props.slug, nameEn: props.nameEn ?? props.slug, kind: props.kind ?? 'NEIGHBOURHOOD', enabled: props.enabled ?? false, area: f.geometry }, tx);
          created += 1;
        }
      }
      await this.audit.record({ actorId: p.userId, action: 'zone.imported', targetType: 'city', targetId: id, after: { created, updated }, reason: input.reason, ip: p.ip }, tx);
      return { created, updated };
    });
  }
}
