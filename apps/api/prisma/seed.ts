/**
 * Idempotent seed (§3): countries, cities and tax placeholders from
 * @yetari/config; the ready-made staff positions (§16.25); and DRAFT legal
 * texts (§16.13) until a lawyer writes them. Zones are drawn by operations in
 * the admin map tools (step 1.4, §16.22); rule values come from the registry
 * defaults and are never seeded here.
 *
 * Run: pnpm --filter @yetari/api db:seed
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { countrySeeds } from '@yetari/config';
import { PrismaClient } from '../src/generated/prisma/client';
import { OWNER_ROLE_KEY, POSITION_TEMPLATES } from '../src/auth/permissions';
import { LEGAL_DRAFTS } from './legal-drafts';

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    for (const c of Object.values(countrySeeds)) {
      const { cities, taxes, ...country } = c;
      await prisma.country.upsert({
        where: { code: country.code },
        create: country,
        // Never re-enable or overwrite what admins changed: only fill identity facts.
        update: { nameFr: country.nameFr, nameEn: country.nameEn, phoneNumberPattern: country.phoneNumberPattern },
      });
      for (const city of cities) {
        const row = await prisma.city.upsert({
          where: { countryCode_slug: { countryCode: country.code, slug: city.slug } },
          create: {
            countryCode: country.code,
            slug: city.slug,
            nameFr: city.nameFr,
            nameEn: city.nameEn,
            enabled: city.enabled,
            timeZone: city.timeZone ?? null,
          },
          update: { nameFr: city.nameFr, nameEn: city.nameEn },
        });
        await prisma.$executeRaw`
          UPDATE "City"
          SET "centre" = ST_SetSRID(ST_MakePoint(${city.centre.lng}, ${city.centre.lat}), 4326)::geography
          WHERE "id" = ${row.id}::uuid AND "centre" IS NULL`;
      }
      for (const tax of taxes) {
        const exists = await prisma.countryTax.findFirst({ where: { countryCode: country.code, code: tax.code } });
        if (!exists) await prisma.countryTax.create({ data: { countryCode: country.code, ...tax } });
      }
      console.log(`Seeded ${country.code}: ${cities.length} cities, ${taxes.length} tax placeholder(s)`);
    }
    for (const p of POSITION_TEMPLATES) {
      const existing = await prisma.staffRole.findUnique({ where: { key: p.key } });
      if (!existing) {
        await prisma.staffRole.create({
          data: { key: p.key, nameFr: p.name.fr, nameEn: p.name.en, permissions: p.permissions, moneyLimits: p.moneyLimits, requiresOwnerConfirmation: p.requiresOwnerConfirmation, isTemplate: true },
        });
      } else if (p.key === OWNER_ROLE_KEY) {
        // The Owner position always holds every permission and needs Owner confirmation (locked).
        await prisma.staffRole.update({ where: { key: p.key }, data: { permissions: p.permissions, requiresOwnerConfirmation: true, archivedAt: null } });
      }
      // Other positions are never overwritten: the founder may have edited them.
    }
    console.log(`Seeded ${POSITION_TEMPLATES.length} staff positions (existing ones left as edited)`);
    for (const doc of LEGAL_DRAFTS) {
      const exists = await prisma.legalDocument.findUnique({ where: { kind_version: { kind: doc.kind, version: doc.version } } });
      if (!exists) await prisma.legalDocument.create({ data: { ...doc, publishedAt: new Date() } });
    }
    console.log(`Seeded ${LEGAL_DRAFTS.length} draft legal texts (to be replaced by lawyer-approved versions)`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
