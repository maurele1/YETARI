import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma, ZoneKind } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** WGS84 point. Longitude first in SQL (ST_MakePoint(lng, lat)), SRID 4326 everywhere. */
export interface LatLng {
  lat: number;
  lng: number;
}

export interface GeoJsonPolygon {
  type: 'Polygon';
  coordinates: number[][][];
}
export interface GeoJsonMultiPolygon {
  type: 'MultiPolygon';
  coordinates: number[][][][];
}
export type ZoneGeometry = GeoJsonPolygon | GeoJsonMultiPolygon;

export interface ZoneRow {
  id: string;
  cityId: string;
  slug: string;
  nameFr: string;
  nameEn: string;
  kind: ZoneKind;
  enabled: boolean;
}

export interface ZoneWithArea extends ZoneRow {
  area: GeoJsonMultiPolygon;
}

export interface NewZone {
  cityId: string;
  slug: string;
  nameFr: string;
  nameEn: string;
  kind?: ZoneKind;
  enabled?: boolean;
  area: ZoneGeometry;
}

type Db = PrismaService | Prisma.TransactionClient;

export function assertLatLng(p: LatLng): void {
  if (
    !Number.isFinite(p.lat) ||
    !Number.isFinite(p.lng) ||
    p.lat < -90 ||
    p.lat > 90 ||
    p.lng < -180 ||
    p.lng > 180
  ) {
    throw new BadRequestException('Invalid coordinates');
  }
}

function assertGeometry(g: ZoneGeometry): void {
  if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon') || !Array.isArray(g.coordinates)) {
    throw new BadRequestException('Zone area must be a GeoJSON Polygon or MultiPolygon');
  }
}

/**
 * The only place that reads or writes spatial columns (CLAUDE.md §11.1).
 * Every query is a parameterised tagged template ($queryRaw / $executeRaw);
 * never build SQL by string concatenation here.
 */
@Injectable()
export class GeoRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Active (non-archived) zones whose area covers the point: ST_Covers(zone.area, point). */
  async zonesCovering(
    point: LatLng,
    opts: { cityId?: string; kinds?: ZoneKind[]; enabledOnly?: boolean } = {},
    db: Db = this.prisma,
  ): Promise<ZoneRow[]> {
    assertLatLng(point);
    const kinds = opts.kinds ?? null;
    return db.$queryRaw<ZoneRow[]>`
      SELECT "id", "cityId", "slug", "nameFr", "nameEn", "kind", "enabled"
      FROM "Zone"
      WHERE "archivedAt" IS NULL
        AND ST_Covers("area", ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326)::geography)
        AND (${opts.cityId ?? null}::uuid IS NULL OR "cityId" = ${opts.cityId ?? null}::uuid)
        AND (${kinds}::text[] IS NULL OR "kind"::text = ANY(${kinds}::text[]))
        AND (${opts.enabledOnly ?? false} = false OR "enabled" = true)
      ORDER BY ST_Area("area") ASC, "slug" ASC`;
  }

  /** Smallest operating zone covering the point, or null when the point is out of zone. */
  async operatingZoneAt(point: LatLng, cityId?: string, db: Db = this.prisma): Promise<ZoneRow | null> {
    const zones = await this.zonesCovering(point, { cityId, kinds: ['OPERATING'], enabledOnly: true }, db);
    return zones[0] ?? null;
  }

  async createZone(input: NewZone, db: Db = this.prisma): Promise<ZoneRow> {
    assertGeometry(input.area);
    const geojson = JSON.stringify(input.area);
    const rows = await db.$queryRaw<ZoneRow[]>`
      INSERT INTO "Zone" ("id", "cityId", "slug", "nameFr", "nameEn", "kind", "enabled", "area", "updatedAt")
      VALUES (
        gen_random_uuid(), ${input.cityId}::uuid, ${input.slug}, ${input.nameFr}, ${input.nameEn},
        ${input.kind ?? 'OPERATING'}::"ZoneKind", ${input.enabled ?? false},
        ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${geojson}), 4326))::geography,
        now()
      )
      RETURNING "id", "cityId", "slug", "nameFr", "nameEn", "kind", "enabled"`;
    const row = rows[0];
    if (!row) throw new Error('Zone insert returned no row');
    return row;
  }

  /** Replaces a zone's polygon (map tools, §16.22). */
  async updateZoneArea(zoneId: string, area: ZoneGeometry, db: Db = this.prisma): Promise<void> {
    assertGeometry(area);
    const geojson = JSON.stringify(area);
    await db.$executeRaw`
      UPDATE "Zone"
      SET "area" = ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${geojson}), 4326))::geography, "updatedAt" = now()
      WHERE "id" = ${zoneId}::uuid`;
  }

  async listZones(cityId: string, db: Db = this.prisma): Promise<ZoneWithArea[]> {
    const rows = await db.$queryRaw<Array<ZoneRow & { area: string }>>`
      SELECT "id", "cityId", "slug", "nameFr", "nameEn", "kind", "enabled",
             ST_AsGeoJSON("area", 6) AS "area"
      FROM "Zone"
      WHERE "cityId" = ${cityId}::uuid AND "archivedAt" IS NULL
      ORDER BY "slug"`;
    return rows.map((r) => ({ ...r, area: JSON.parse(r.area) as GeoJsonMultiPolygon }));
  }

  async setCityCentre(cityId: string, centre: LatLng, db: Db = this.prisma): Promise<void> {
    assertLatLng(centre);
    await db.$executeRaw`
      UPDATE "City"
      SET "centre" = ST_SetSRID(ST_MakePoint(${centre.lng}, ${centre.lat}), 4326)::geography, "updatedAt" = now()
      WHERE "id" = ${cityId}::uuid`;
  }

  /** Sets a store's pin (same transaction as the store row; a commit-time trigger requires it). */
  async setStoreLocation(storeId: string, p: LatLng, db: Db = this.prisma): Promise<void> {
    assertLatLng(p);
    await db.$executeRaw`
      UPDATE "Store" SET "location" = ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography
      WHERE "id" = ${storeId}::uuid`;
  }

  async setAddressLocation(addressId: string, p: LatLng, db: Db = this.prisma): Promise<void> {
    assertLatLng(p);
    await db.$executeRaw`
      UPDATE "Address" SET "location" = ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography
      WHERE "id" = ${addressId}::uuid`;
  }

  async storeLocations(ids: readonly string[], db: Db = this.prisma): Promise<Map<string, LatLng>> {
    if (ids.length === 0) return new Map();
    const rows = await db.$queryRaw<Array<{ id: string; lat: number; lng: number }>>`
      SELECT "id", ST_Y("location"::geometry) AS "lat", ST_X("location"::geometry) AS "lng"
      FROM "Store" WHERE "id" = ANY(${[...ids]}::uuid[]) AND "location" IS NOT NULL`;
    return new Map(rows.map((r) => [r.id, { lat: r.lat, lng: r.lng }]));
  }

  async addressLocations(ids: readonly string[], db: Db = this.prisma): Promise<Map<string, LatLng>> {
    if (ids.length === 0) return new Map();
    const rows = await db.$queryRaw<Array<{ id: string; lat: number; lng: number }>>`
      SELECT "id", ST_Y("location"::geometry) AS "lat", ST_X("location"::geometry) AS "lng"
      FROM "Address" WHERE "id" = ANY(${[...ids]}::uuid[]) AND "location" IS NOT NULL`;
    return new Map(rows.map((r) => [r.id, { lat: r.lat, lng: r.lng }]));
  }

  /** Rider position (§9, §12.3): keeps only the newest fix; an older batched point never overwrites a newer one. */
  async setRiderLocation(userId: string, p: LatLng, accuracyMeters: number | null, at: Date, db: Db = this.prisma): Promise<boolean> {
    assertLatLng(p);
    const n = await db.$executeRaw`
      UPDATE "RiderPresence"
      SET "location" = ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography,
          "accuracyMeters" = ${accuracyMeters}, "locationAt" = ${at}, "updatedAt" = now()
      WHERE "userId" = ${userId}::uuid AND ("locationAt" IS NULL OR "locationAt" < ${at})`;
    return n > 0;
  }

  async riderLocations(userIds: readonly string[], db: Db = this.prisma): Promise<Map<string, LatLng>> {
    if (userIds.length === 0) return new Map();
    const rows = await db.$queryRaw<Array<{ id: string; lat: number; lng: number }>>`
      SELECT "userId" AS "id", ST_Y("location"::geometry) AS "lat", ST_X("location"::geometry) AS "lng"
      FROM "RiderPresence" WHERE "userId" = ANY(${[...userIds]}::uuid[]) AND "location" IS NOT NULL`;
    return new Map(rows.map((r) => [r.id, { lat: r.lat, lng: r.lng }]));
  }

  /** Smallest pricing neighbourhood covering the point (§16.16), or null. */
  async neighbourhoodAt(point: LatLng, cityId: string, db: Db = this.prisma): Promise<ZoneRow | null> {
    const zones = await this.zonesCovering(point, { cityId, kinds: ['NEIGHBOURHOOD'] }, db);
    return zones[0] ?? null;
  }

  /** Archives a zone (map tools): it stops matching points; history and prices keep its id. */
  async archiveZone(zoneId: string, db: Db = this.prisma): Promise<void> {
    await db.$executeRaw`UPDATE "Zone" SET "archivedAt" = now(), "updatedAt" = now() WHERE "id" = ${zoneId}::uuid AND "archivedAt" IS NULL`;
  }

  async zoneArea(zoneId: string, db: Db = this.prisma): Promise<GeoJsonMultiPolygon | null> {
    const rows = await db.$queryRaw<Array<{ area: string }>>`
      SELECT ST_AsGeoJSON("area", 6) AS "area" FROM "Zone" WHERE "id" = ${zoneId}::uuid`;
    return rows[0] ? (JSON.parse(rows[0].area) as GeoJsonMultiPolygon) : null;
  }

  /** Validity of a drawn polygon (self-intersections, too few points) before saving. */
  async geometryProblem(area: ZoneGeometry, db: Db = this.prisma): Promise<string | null> {
    assertGeometry(area);
    const geojson = JSON.stringify(area);
    try {
      const rows = await db.$queryRaw<Array<{ valid: boolean; reason: string }>>`
        SELECT ST_IsValid(g) AS "valid", ST_IsValidReason(g) AS "reason"
        FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON(${geojson}), 4326) AS g) s`;
      const r = rows[0];
      return r && !r.valid ? r.reason : null;
    } catch {
      return 'Invalid GeoJSON';
    }
  }

  /** Geodesic distance in metres between two points (ST_Distance on geography). */
  async distanceMeters(a: LatLng, b: LatLng, db: Db = this.prisma): Promise<number> {
    assertLatLng(a);
    assertLatLng(b);
    const rows = await db.$queryRaw<Array<{ d: number }>>`
      SELECT ST_Distance(
        ST_SetSRID(ST_MakePoint(${a.lng}, ${a.lat}), 4326)::geography,
        ST_SetSRID(ST_MakePoint(${b.lng}, ${b.lat}), 4326)::geography
      )::float8 AS "d"`;
    return rows[0]?.d ?? Number.NaN;
  }

  /**
   * Riders who may receive an automatic offer for an order (§9, §16.5, §16.28 first filters), nearest first:
   * an active RIDER membership in the city, APPROVED, no expired document, ONLINE, a position fresher than
   * `freshnessSeconds` within `radiusMeters` of the pickup (ST_DWithin), no active job, no other pending
   * offer, not already offered this order, and a vehicle type and equipment that fit the job (§16.28).
   */
  async dispatchCandidates(
    q: { cityId: string; orderId: string; pickup: LatLng; radiusMeters: number; freshnessSeconds: number; limit: number; vehicleTypes: readonly string[]; equipment: readonly string[] },
    db: Db = this.prisma,
  ): Promise<Array<{ riderId: string; distanceMeters: number }>> {
    assertLatLng(q.pickup);
    return db.$queryRaw<Array<{ riderId: string; distanceMeters: number }>>`
      WITH pickup AS (SELECT ST_SetSRID(ST_MakePoint(${q.pickup.lng}, ${q.pickup.lat}), 4326)::geography AS g)
      SELECT p."userId" AS "riderId", ST_Distance(p."location", pickup.g)::float8 AS "distanceMeters"
      FROM "RiderPresence" p
      CROSS JOIN pickup
      JOIN "RiderProfile" rp ON rp."userId" = p."userId" AND rp."status" = 'APPROVED'
      WHERE p."availability" = 'ONLINE'
        AND rp."vehicleType" = ANY(${[...q.vehicleTypes]}::text[])
        AND rp."equipment" @> ${[...q.equipment]}::text[]
        AND p."location" IS NOT NULL
        AND p."locationAt" > now() - make_interval(secs => ${q.freshnessSeconds})
        AND ST_DWithin(p."location", pickup.g, ${q.radiusMeters})
        AND EXISTS (SELECT 1 FROM "Membership" m WHERE m."userId" = p."userId" AND m."role" = 'RIDER' AND m."status" = 'ACTIVE' AND m."scopeType" = 'CITY' AND m."scopeId" = ${q.cityId})
        AND NOT EXISTS (SELECT 1 FROM "RiderDocument" d WHERE d."userId" = p."userId" AND d."expiresAt" IS NOT NULL AND d."expiresAt" <= now())
        AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."assignedRiderId" = p."userId" AND o."assignmentStatus" = 'ASSIGNED' AND o."fulfilmentStatus" NOT IN ('DELIVERED', 'COLLECTED', 'CANCELLED', 'FAILED'))
        AND NOT EXISTS (SELECT 1 FROM "DispatchOffer" f WHERE f."riderId" = p."userId" AND f."outcome" = 'PENDING' AND f."expiresAt" > now())
        AND NOT EXISTS (SELECT 1 FROM "DispatchOffer" f WHERE f."riderId" = p."userId" AND f."orderId" = ${q.orderId}::uuid)
      ORDER BY "distanceMeters" ASC
      LIMIT ${q.limit}`;
  }

  /** The customer's shared live position for one job (§16.23); an older fix never overwrites a newer one. */
  async setCustomerLiveLocation(orderId: string, userId: string, p: LatLng, accuracyMeters: number | null, at: Date, db: Db = this.prisma): Promise<void> {
    assertLatLng(p);
    await db.$executeRaw`
      INSERT INTO "CustomerLiveLocation" ("orderId", "userId", "location", "accuracyMeters", "locationAt", "stoppedAt", "updatedAt")
      VALUES (${orderId}::uuid, ${userId}::uuid, ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography, ${accuracyMeters}, ${at}, NULL, now())
      ON CONFLICT ("orderId") DO UPDATE
      SET "location" = EXCLUDED."location", "accuracyMeters" = EXCLUDED."accuracyMeters", "locationAt" = EXCLUDED."locationAt", "stoppedAt" = NULL, "updatedAt" = now()
      WHERE "CustomerLiveLocation"."locationAt" IS NULL OR "CustomerLiveLocation"."locationAt" < EXCLUDED."locationAt" OR "CustomerLiveLocation"."stoppedAt" IS NOT NULL`;
  }

  async customerLiveLocation(orderId: string, db: Db = this.prisma): Promise<{ location: LatLng; accuracyMeters: number | null; locationAt: Date } | null> {
    const rows = await db.$queryRaw<Array<{ lat: number; lng: number; accuracyMeters: number | null; locationAt: Date }>>`
      SELECT ST_Y("location"::geometry) AS "lat", ST_X("location"::geometry) AS "lng", "accuracyMeters", "locationAt"
      FROM "CustomerLiveLocation" WHERE "orderId" = ${orderId}::uuid AND "stoppedAt" IS NULL AND "location" IS NOT NULL`;
    const r = rows[0];
    return r ? { location: { lat: r.lat, lng: r.lng }, accuracyMeters: r.accuracyMeters, locationAt: r.locationAt } : null;
  }

  /** Whether a point lies in a zone (ST_Covers), for the arrival geofence when only a zone was given (§16.23). */
  async zoneCovers(zoneId: string, p: LatLng, db: Db = this.prisma): Promise<boolean> {
    assertLatLng(p);
    const rows = await db.$queryRaw<Array<{ inside: boolean }>>`
      SELECT ST_Covers("area", ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography) AS "inside" FROM "Zone" WHERE "id" = ${zoneId}::uuid`;
    return rows[0]?.inside ?? false;
  }

  /** A point inside the zone to aim for when only a zone was given (ST_PointOnSurface). */
  async zoneCentre(zoneId: string, db: Db = this.prisma): Promise<LatLng | null> {
    const rows = await db.$queryRaw<Array<{ lat: number; lng: number }>>`
      SELECT ST_Y(c) AS "lat", ST_X(c) AS "lng" FROM (SELECT ST_PointOnSurface("area"::geometry) AS c FROM "Zone" WHERE "id" = ${zoneId}::uuid) s`;
    return rows[0] ? { lat: rows[0].lat, lng: rows[0].lng } : null;
  }
}
