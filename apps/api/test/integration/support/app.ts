import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/prisma/prisma.service';
import { GeoRepository, type GeoJsonPolygon } from '../../../src/geo/geo.repository';
import { RulesService } from '../../../src/rules/rules.service';

export async function bootApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  // Each test client gets its own address so per-IP code limits do not leak between tests.
  (app as unknown as { set: (k: string, v: unknown) => void }).set('trust proxy', true);
  await app.init();
  return app;
}

/** Square polygon of `halfSideDeg` around a point (test data only). */
export function square(lng: number, lat: number, halfSideDeg: number): GeoJsonPolygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [lng - halfSideDeg, lat - halfSideDeg],
        [lng + halfSideDeg, lat - halfSideDeg],
        [lng + halfSideDeg, lat + halfSideDeg],
        [lng - halfSideDeg, lat + halfSideDeg],
        [lng - halfSideDeg, lat - halfSideDeg],
      ],
    ],
  };
}

/**
 * Creates an isolated test country (user-assigned ISO code X?) with one city,
 * so tests never change Cameroon or platform-wide values.
 */
export async function createTestCountry(app: INestApplication, code: string, opts: { autoDispatch?: boolean } = {}) {
  const prisma = app.get(PrismaService);
  await removeTestCountry(app, code);
  await prisma.country.create({
    data: {
      code,
      nameFr: `Test ${code}`,
      nameEn: `Test ${code}`,
      currency: 'XAF',
      currencyDecimals: 0,
      callingCode: '+999',
      phoneNumberPattern: '^\\d{9}$',
      timeZone: 'Africa/Douala',
      defaultLanguage: 'fr',
      languages: ['fr', 'en'],
      paymentMethods: ['CASH'],
      enabled: true,
    },
  });
  const city = await prisma.city.create({
    data: { countryCode: code, slug: 'testville', nameFr: 'Testville', nameEn: 'Testville', enabled: true },
  });
  const zone = await app.get(GeoRepository).createZone({
    cityId: city.id,
    slug: 'centre',
    nameFr: 'Centre',
    nameEn: 'Centre',
    enabled: true,
    area: square(9.7, 4.05, 0.01),
  });
  // Automatic dispatch (§9) would make offers in the background while a test drives orders by hand;
  // it stays off unless the test is about it.
  if (!opts.autoDispatch) await app.get(RulesService).change({ key: 'dispatch.automatic', scopeLevel: 'COUNTRY', scopeId: code, value: false, reason: 'test: dispatch by hand' }, { id: 'test' });
  return { code, cityId: city.id, zoneId: zone.id };
}

export async function removeTestCountry(app: INestApplication, code: string) {
  const prisma = app.get(PrismaService);
  const cities = await prisma.city.findMany({ where: { countryCode: code }, select: { id: true } });
  await prisma.zone.deleteMany({ where: { cityId: { in: cities.map((c) => c.id) } } });
  await prisma.city.deleteMany({ where: { countryCode: code } });
  await prisma.countryTax.deleteMany({ where: { countryCode: code } });
  await prisma.country.deleteMany({ where: { code } });
}
