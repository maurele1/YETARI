-- Step 1.2 initial schema. HAND-WRITTEN / REVIEWED (CLAUDE.md §11.1).
-- Table DDL mirrors prisma/schema.prisma; the PostGIS extension, spatial
-- columns and GIST indexes, partial unique indexes, CHECK constraints and
-- append-only triggers are maintained by hand in this file.

CREATE EXTENSION IF NOT EXISTS postgis;

-- CreateSchema

-- CreateEnum
CREATE TYPE "ZoneKind" AS ENUM ('OPERATING', 'NEIGHBOURHOOD', 'RESTRICTED', 'NIGHT');

-- CreateEnum
CREATE TYPE "TaxAppliesTo" AS ENUM ('ITEMS', 'DELIVERY_FEE', 'SERVICE_FEE', 'COMMISSION', 'SUBSCRIPTION');

-- CreateEnum
CREATE TYPE "ScopeLevel" AS ENUM ('PLATFORM', 'COUNTRY', 'CITY', 'ZONE', 'MERCHANT_TYPE', 'MERCHANT', 'BRANCH');

-- CreateEnum
CREATE TYPE "RuleChangeStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "Country" (
    "code" CHAR(2) NOT NULL,
    "nameFr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "currencyDecimals" SMALLINT NOT NULL,
    "callingCode" TEXT NOT NULL,
    "phoneNumberPattern" TEXT NOT NULL,
    "timeZone" TEXT NOT NULL,
    "defaultLanguage" TEXT NOT NULL,
    "languages" TEXT[],
    "paymentMethods" TEXT[],
    "taxRegistrationNumber" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Country_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "City" (
    "id" UUID NOT NULL,
    "countryCode" CHAR(2) NOT NULL,
    "slug" TEXT NOT NULL,
    "nameFr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "timeZone" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "centre" geography(Point, 4326),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "City_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Zone" (
    "id" UUID NOT NULL,
    "cityId" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "nameFr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "kind" "ZoneKind" NOT NULL DEFAULT 'OPERATING',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "area" geography(MultiPolygon, 4326) NOT NULL,
    "archivedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Zone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CountryTax" (
    "id" UUID NOT NULL,
    "countryCode" CHAR(2) NOT NULL,
    "code" TEXT NOT NULL,
    "rateBps" INTEGER NOT NULL,
    "appliesTo" "TaxAppliesTo"[],
    "pricesIncludeTax" BOOLEAN NOT NULL,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CountryTax_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RuleChange" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "scopeLevel" "ScopeLevel" NOT NULL,
    "scopeId" TEXT NOT NULL,
    "windowKey" TEXT NOT NULL DEFAULT '',
    "timeWindow" JSONB,
    "value" JSONB,
    "version" INTEGER NOT NULL,
    "status" "RuleChangeStatus" NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "rollbackOfId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RuleChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminAuditLog" (
    "id" UUID NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "reason" TEXT NOT NULL,
    "ip" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "City_centre_idx" ON "City" USING GIST ("centre");

-- CreateIndex
CREATE UNIQUE INDEX "City_countryCode_slug_key" ON "City"("countryCode", "slug");

-- CreateIndex
CREATE INDEX "Zone_cityId_idx" ON "Zone"("cityId");

-- CreateIndex
CREATE INDEX "Zone_area_idx" ON "Zone" USING GIST ("area");

-- CreateIndex
CREATE INDEX "CountryTax_countryCode_code_idx" ON "CountryTax"("countryCode", "code");

-- CreateIndex
CREATE INDEX "RuleChange_key_status_effectiveFrom_idx" ON "RuleChange"("key", "status", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "RuleChange_key_scopeLevel_scopeId_windowKey_version_key" ON "RuleChange"("key", "scopeLevel", "scopeId", "windowKey", "version");

-- CreateIndex
CREATE INDEX "AdminAuditLog_targetType_targetId_createdAt_idx" ON "AdminAuditLog"("targetType", "targetId", "createdAt");

-- CreateIndex
CREATE INDEX "AdminAuditLog_actorId_createdAt_idx" ON "AdminAuditLog"("actorId", "createdAt");

-- AddForeignKey
ALTER TABLE "City" ADD CONSTRAINT "City_countryCode_fkey" FOREIGN KEY ("countryCode") REFERENCES "Country"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Zone" ADD CONSTRAINT "Zone_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CountryTax" ADD CONSTRAINT "CountryTax_countryCode_fkey" FOREIGN KEY ("countryCode") REFERENCES "Country"("code") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===========================================================================
-- Hand-written integrity rules
-- ===========================================================================

-- Zones: slug unique per city among non-archived zones (partial unique index).
CREATE UNIQUE INDEX "Zone_cityId_slug_active_key" ON "Zone" ("cityId", "slug") WHERE "archivedAt" IS NULL;

-- Zones: polygon must be valid and non-empty (SRID 4326 is enforced by the column type).
ALTER TABLE "Zone" ADD CONSTRAINT "Zone_area_valid_chk"
  CHECK (NOT ST_IsEmpty("area"::geometry) AND ST_IsValid("area"::geometry));

-- Countries: ISO formats.
ALTER TABLE "Country" ADD CONSTRAINT "Country_code_format_chk" CHECK ("code" ~ '^[A-Z]{2}$');
ALTER TABLE "Country" ADD CONSTRAINT "Country_currency_format_chk" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "Country" ADD CONSTRAINT "Country_currencyDecimals_chk" CHECK ("currencyDecimals" BETWEEN 0 AND 3);

-- Taxes: basis points within 0..100 %.
ALTER TABLE "CountryTax" ADD CONSTRAINT "CountryTax_rateBps_chk" CHECK ("rateBps" BETWEEN 0 AND 10000);

-- Rules center: versions start at 1; at most one change waiting for approval per stream.
ALTER TABLE "RuleChange" ADD CONSTRAINT "RuleChange_version_chk" CHECK ("version" >= 1);
ALTER TABLE "RuleChange" ADD CONSTRAINT "RuleChange_reason_chk" CHECK (length(trim("reason")) > 0);
CREATE UNIQUE INDEX "RuleChange_one_pending_per_stream_key"
  ON "RuleChange" ("key", "scopeLevel", "scopeId", "windowKey") WHERE "status" = 'PENDING_APPROVAL';

-- RuleChange is append-only: no DELETE; UPDATE only to decide a pending change once
-- (status PENDING_APPROVAL -> APPROVED/REJECTED, setting decidedBy/decidedAt/version/effectiveFrom).
CREATE FUNCTION yetari_rule_change_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RuleChange is append-only (delete refused)';
  END IF;
  IF OLD."status" <> 'PENDING_APPROVAL' OR NEW."status" = 'PENDING_APPROVAL' THEN
    RAISE EXCEPTION 'RuleChange is append-only (only a pending change can be decided, once)';
  END IF;
  IF NEW."key" <> OLD."key" OR NEW."scopeLevel" <> OLD."scopeLevel" OR NEW."scopeId" <> OLD."scopeId"
     OR NEW."windowKey" <> OLD."windowKey" OR NEW."value" IS DISTINCT FROM OLD."value"
     OR NEW."timeWindow" IS DISTINCT FROM OLD."timeWindow" OR NEW."createdBy" <> OLD."createdBy"
     OR NEW."reason" <> OLD."reason" OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'RuleChange content is immutable';
  END IF;
  IF NEW."decidedBy" IS NULL OR NEW."decidedBy" = OLD."createdBy" THEN
    RAISE EXCEPTION 'A rule change must be decided by a second person';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "RuleChange_append_only"
  BEFORE UPDATE OR DELETE ON "RuleChange"
  FOR EACH ROW EXECUTE FUNCTION yetari_rule_change_guard();

-- AdminAuditLog is append-only (§16.11): no UPDATE, DELETE or TRUNCATE.
CREATE FUNCTION yetari_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% refused)', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AdminAuditLog_append_only"
  BEFORE UPDATE OR DELETE ON "AdminAuditLog"
  FOR EACH ROW EXECUTE FUNCTION yetari_append_only();

CREATE TRIGGER "AdminAuditLog_no_truncate"
  BEFORE TRUNCATE ON "AdminAuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION yetari_append_only();
