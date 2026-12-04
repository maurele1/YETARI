import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GeoRepository } from '../../src/geo/geo.repository';
import { PrismaService } from '../../src/prisma/prisma.service';
import { bootApp, createTestCountry, removeTestCountry, square } from './support/app';

const CODE = 'XG';

describe('GeoRepository on real PostGIS (§11.1)', () => {
  let app: INestApplication;
  let geo: GeoRepository;
  let prisma: PrismaService;
  let cityId: string;
  let bigZoneId: string;

  beforeAll(async () => {
    app = await bootApp();
    geo = app.get(GeoRepository);
    prisma = app.get(PrismaService);
    const t = await createTestCountry(app, CODE);
    cityId = t.cityId;
    bigZoneId = t.zoneId; // 'centre': ±0.01° around (9.70, 4.05)
  });
  afterAll(async () => {
    await removeTestCountry(app, CODE);
    await app.close();
  });

  it('finds the zones covering a point, smallest first (ST_Covers)', async () => {
    const small = await geo.createZone({
      cityId,
      slug: 'akwa-test',
      nameFr: 'Akwa (test)',
      nameEn: 'Akwa (test)',
      kind: 'OPERATING',
      enabled: true,
      area: square(9.7, 4.05, 0.002),
    });
    const zones = await geo.zonesCovering({ lat: 4.05, lng: 9.7 }, { cityId });
    expect(zones.map((z) => z.id)).toEqual([small.id, bigZoneId]);
    expect((await geo.operatingZoneAt({ lat: 4.05, lng: 9.7 }, cityId))?.id).toBe(small.id);
  });

  it('treats the boundary as inside (covers, not contains)', async () => {
    const zones = await geo.zonesCovering({ lat: 4.05, lng: 9.71 }, { cityId });
    expect(zones.map((z) => z.id)).toContain(bigZoneId);
  });

  it('returns nothing for an out-of-zone point (rejected at quote time, §2)', async () => {
    expect(await geo.zonesCovering({ lat: 4.2, lng: 9.9 }, { cityId })).toEqual([]);
    expect(await geo.operatingZoneAt({ lat: 4.2, lng: 9.9 }, cityId)).toBeNull();
  });

  it('ignores disabled zones for operating-zone lookup', async () => {
    await geo.createZone({
      cityId,
      slug: 'disabled-test',
      nameFr: 'Off',
      nameEn: 'Off',
      enabled: false,
      area: square(9.75, 4.1, 0.001),
    });
    expect(await geo.operatingZoneAt({ lat: 4.1, lng: 9.75 }, cityId)).toBeNull();
    expect((await geo.zonesCovering({ lat: 4.1, lng: 9.75 }, { cityId })).length).toBe(1);
  });

  it('filters by zone kind', async () => {
    await geo.createZone({
      cityId,
      slug: 'night-test',
      nameFr: 'Nuit',
      nameEn: 'Night',
      kind: 'NIGHT',
      enabled: true,
      area: square(9.7, 4.05, 0.003),
    });
    const night = await geo.zonesCovering({ lat: 4.05, lng: 9.7 }, { cityId, kinds: ['NIGHT'] });
    expect(night.map((z) => z.slug)).toEqual(['night-test']);
  });

  it('enforces unique slugs per city among active zones only (partial unique index)', async () => {
    const input = { cityId, slug: 'dup', nameFr: 'Dup', nameEn: 'Dup', area: square(9.69, 4.04, 0.001) };
    const first = await geo.createZone(input);
    await expect(geo.createZone(input)).rejects.toThrow();
    await prisma.zone.update({ where: { id: first.id }, data: { archivedAt: new Date() } });
    await expect(geo.createZone(input)).resolves.toMatchObject({ slug: 'dup' });
  });

  it('rejects invalid polygons (CHECK constraint)', async () => {
    const bowtie = {
      type: 'Polygon' as const,
      coordinates: [[[9.6, 4.0], [9.62, 4.02], [9.62, 4.0], [9.6, 4.02], [9.6, 4.0]]],
    };
    await expect(
      geo.createZone({ cityId, slug: 'bowtie', nameFr: 'X', nameEn: 'X', area: bowtie }),
    ).rejects.toThrow();
  });

  it('stores SRID 4326 geography and returns GeoJSON', async () => {
    const rows = await prisma.$queryRaw<Array<{ srid: number; type: string }>>`
      SELECT ST_SRID("area"::geometry) AS srid, GeometryType("area"::geometry) AS type
      FROM "Zone" WHERE "id" = ${bigZoneId}::uuid`;
    expect(rows[0]).toEqual({ srid: 4326, type: 'MULTIPOLYGON' });
    const zones = await geo.listZones(cityId);
    expect(zones.find((z) => z.id === bigZoneId)?.area.type).toBe('MultiPolygon');
  });

  it('uses a GIST index for zone lookups', async () => {
    const idx = await prisma.$queryRaw<Array<{ indexdef: string }>>`
      SELECT indexdef FROM pg_indexes WHERE tablename = 'Zone' AND indexname = 'Zone_area_idx'`;
    expect(idx[0]?.indexdef).toMatch(/USING gist/i);
  });

  it('measures geodesic distance in metres', async () => {
    const d = await geo.distanceMeters({ lat: 4.05, lng: 9.7 }, { lat: 4.05, lng: 9.705 });
    expect(d).toBeGreaterThan(540);
    expect(d).toBeLessThan(570);
  });

  it('rejects invalid coordinates before touching SQL', async () => {
    await expect(geo.zonesCovering({ lat: 95, lng: 9.7 })).rejects.toThrow('Invalid coordinates');
  });
});
