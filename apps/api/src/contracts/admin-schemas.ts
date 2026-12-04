import { z } from 'zod';
import { LatLng } from './schemas';

/** Admin request bodies (Pricing center, map tools). Bounds are input formats. */

const SCOPE_LEVELS = ['COUNTRY', 'CITY', 'ZONE', 'MERCHANT_TYPE', 'MERCHANT', 'BRANCH'] as const;
const reason = z.string().trim().min(1).max(500);
const TimeWindow = z.object({ days: z.array(z.number().int().min(1).max(7)).min(1).max(7), start: z.string(), end: z.string() });

export const PriceChangeBody = z
  .object({
    scopeLevel: z.enum(SCOPE_LEVELS),
    scopeId: z.string().min(1).max(80),
    service: z.string().min(1).max(20).default('*'),
    value: z.record(z.string(), z.unknown()).nullable(),
    timeWindow: TimeWindow.nullable().optional(),
    effectiveFrom: z.string().optional(),
    effectiveTo: z.string().nullable().optional(),
    reason,
    confirmGuard: z.boolean().optional(),
  })
  .meta({ id: 'PriceChangeBody' });

export const ReasonBody = z.object({ reason }).meta({ id: 'ReasonBody' });

export const SimulateBody = z
  .object({
    priceType: z.string().min(1).max(80),
    change: PriceChangeBody.extend({ reason: z.string().max(500).optional().default('simulation') }),
    samples: z
      .array(
        z.object({
          pickup: LatLng,
          dropoff: LatLng,
          service: z.string().min(1).max(20),
          subtotalMinor: z.string().regex(/^\d+$/).default('0'),
          fulfilmentMethod: z.enum(['DELIVERY', 'PICKUP']).optional(),
          at: z.string().optional(),
        }),
      )
      .min(1)
      .max(10),
  })
  .meta({ id: 'SimulateBody' });

export const MatrixSaveBody = z
  .object({
    cells: z
      .array(z.object({ originZoneId: z.uuid(), destinationZoneId: z.uuid(), amountMinor: z.string().regex(/^\d+$/) }))
      .max(10_000),
    effectiveFrom: z.string().optional(),
    reason,
    confirmGuard: z.boolean().optional(),
  })
  .meta({ id: 'MatrixSaveBody' });

export const MatrixImportBody = z
  .object({ csv: z.string().max(2_000_000), mode: z.enum(['MERGE', 'REPLACE']), reason: z.string().max(500).optional(), effectiveFrom: z.string().optional(), confirmGuard: z.boolean().optional() })
  .meta({ id: 'MatrixImportBody' });

const Polygon = z.object({ type: z.literal('Polygon'), coordinates: z.array(z.array(z.array(z.number()).min(2).max(3)).min(4)).min(1) });
const MultiPolygon = z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(z.array(z.array(z.array(z.number()).min(2).max(3)).min(4)).min(1)).min(1) });
export const ZoneGeometryBody = z.union([Polygon, MultiPolygon]).meta({ id: 'ZoneGeometry' });

export const ZoneCreateBody = z
  .object({
    slug: z.string().regex(/^[a-z0-9-]{2,60}$/),
    nameFr: z.string().trim().min(1).max(120),
    nameEn: z.string().trim().min(1).max(120),
    kind: z.enum(['OPERATING', 'NEIGHBOURHOOD', 'RESTRICTED', 'NIGHT']),
    enabled: z.boolean().default(false),
    area: ZoneGeometryBody,
    reason,
  })
  .meta({ id: 'ZoneCreateBody' });

export const ZoneUpdateBody = z
  .object({
    nameFr: z.string().trim().min(1).max(120).optional(),
    nameEn: z.string().trim().min(1).max(120).optional(),
    enabled: z.boolean().optional(),
    area: ZoneGeometryBody.optional(),
    reason,
  })
  .meta({ id: 'ZoneUpdateBody' });

export const ZoneImportBody = z
  .object({
    featureCollection: z.object({
      type: z.literal('FeatureCollection'),
      features: z
        .array(
          z.object({
            type: z.literal('Feature'),
            properties: z.object({ slug: z.string(), nameFr: z.string().optional(), nameEn: z.string().optional(), kind: z.enum(['OPERATING', 'NEIGHBOURHOOD', 'RESTRICTED', 'NIGHT']).optional(), enabled: z.boolean().optional() }).loose(),
            geometry: ZoneGeometryBody,
          }),
        )
        .max(500),
    }),
    reason,
  })
  .meta({ id: 'ZoneImportBody' });
