-- Catalogue, addresses, Pricing center, quotes and orders (§5, §6, §12.1, §16.3, §16.7, §16.15, §16.16, §16.38).
-- Generated tables, then hand-written constraints and append-only guards that Prisma cannot express.
-- CreateEnum
CREATE TYPE "MerchantType" AS ENUM ('RESTAURANT', 'GROCERY', 'SHOP', 'PHARMACY');

-- CreateEnum
CREATE TYPE "MerchantStatus" AS ENUM ('PENDING', 'APPROVED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "StoreStatus" AS ENUM ('OPEN', 'BUSY', 'PAUSED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ProductStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "SizeClass" AS ENUM ('SMALL', 'MEDIUM', 'LARGE', 'BULKY');

-- CreateEnum
CREATE TYPE "PinSource" AS ENUM ('GPS', 'MANUAL');

-- CreateEnum
CREATE TYPE "OrderType" AS ENUM ('FOOD', 'GROCERY', 'SHOP', 'PHARMACY', 'PARCEL');

-- CreateEnum
CREATE TYPE "FulfilmentMethod" AS ENUM ('DELIVERY', 'PICKUP', 'DINE_IN');

-- CreateEnum
CREATE TYPE "FulfilmentStatus" AS ENUM ('CREATED', 'PLACED', 'MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP', 'DELIVERED', 'COLLECTED', 'CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('UNPAID', 'PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "AssignmentStatus" AS ENUM ('UNASSIGNED', 'OFFERED', 'ASSIGNED', 'EXPIRED', 'RELEASED');

-- CreateEnum
CREATE TYPE "PrescriptionStatus" AS ENUM ('NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "OrderMachine" AS ENUM ('FULFILMENT', 'PAYMENT', 'ASSIGNMENT', 'PRESCRIPTION');

-- CreateTable
CREATE TABLE "Merchant" (
    "id" UUID NOT NULL,
    "countryCode" CHAR(2) NOT NULL,
    "legalName" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "type" "MerchantType" NOT NULL,
    "status" "MerchantStatus" NOT NULL DEFAULT 'PENDING',
    "taxId" TEXT,
    "approvedAt" TIMESTAMPTZ(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Merchant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Store" (
    "id" UUID NOT NULL,
    "merchantId" UUID NOT NULL,
    "cityId" UUID NOT NULL,
    "zoneId" UUID,
    "name" TEXT NOT NULL,
    "descriptionFr" TEXT,
    "descriptionEn" TEXT,
    "category" TEXT NOT NULL,
    "status" "StoreStatus" NOT NULL DEFAULT 'CLOSED',
    "busyExtraMinutes" INTEGER NOT NULL DEFAULT 0,
    "avgPrepMinutes" INTEGER NOT NULL,
    "minimumOrderMinor" BIGINT,
    "currency" CHAR(3) NOT NULL,
    "deliveryEnabled" BOOLEAN NOT NULL DEFAULT true,
    "pickupEnabled" BOOLEAN NOT NULL DEFAULT false,
    "addressText" TEXT NOT NULL,
    "landmark" TEXT NOT NULL,
    "quartier" TEXT NOT NULL,
    "phoneE164" TEXT NOT NULL,
    "location" geography(Point, 4326),
    "missedInARow" INTEGER NOT NULL DEFAULT 0,
    "autoPausedAt" TIMESTAMPTZ(3),
    "archivedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Store_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreHours" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "weekday" SMALLINT NOT NULL,
    "opens" TEXT NOT NULL,
    "closes" TEXT NOT NULL,

    CONSTRAINT "StoreHours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreException" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "date" TEXT NOT NULL,
    "closed" BOOLEAN NOT NULL DEFAULT true,
    "opens" TEXT,
    "closes" TEXT,
    "note" TEXT,

    CONSTRAINT "StoreException_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "nameFr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "descriptionFr" TEXT,
    "descriptionEn" TEXT,
    "category" TEXT,
    "status" "ProductStatus" NOT NULL DEFAULT 'DRAFT',
    "priceMinor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "inStock" BOOLEAN NOT NULL DEFAULT true,
    "sizeClass" "SizeClass" NOT NULL DEFAULT 'SMALL',
    "weightGrams" INTEGER,
    "ageRestricted" BOOLEAN NOT NULL DEFAULT false,
    "prescriptionRequired" BOOLEAN NOT NULL DEFAULT false,
    "prepMinutes" INTEGER,
    "position" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModifierGroup" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "nameFr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "minSelect" INTEGER NOT NULL DEFAULT 0,
    "maxSelect" INTEGER NOT NULL DEFAULT 1,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ModifierGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Modifier" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "nameFr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "priceDeltaMinor" BIGINT NOT NULL DEFAULT 0,
    "inStock" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Modifier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Address" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "label" TEXT,
    "location" geography(Point, 4326),
    "pinSource" "PinSource" NOT NULL,
    "accuracyMeters" INTEGER,
    "landmark" TEXT NOT NULL,
    "quartier" TEXT NOT NULL,
    "details" TEXT,
    "contactName" TEXT NOT NULL,
    "contactPhone" TEXT NOT NULL,
    "cityId" UUID,
    "archivedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Address_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceChange" (
    "id" UUID NOT NULL,
    "priceType" TEXT NOT NULL,
    "scopeLevel" "ScopeLevel" NOT NULL,
    "scopeId" TEXT NOT NULL,
    "service" TEXT NOT NULL DEFAULT '*',
    "windowKey" TEXT NOT NULL DEFAULT '',
    "timeWindow" JSONB,
    "value" JSONB,
    "currency" CHAR(3) NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "RuleChangeStatus" NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "effectiveTo" TIMESTAMPTZ(3),
    "reason" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "rollbackOfId" UUID,
    "guardOverride" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceMatrixVersion" (
    "id" UUID NOT NULL,
    "cityId" UUID NOT NULL,
    "service" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "RuleChangeStatus" NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "effectiveTo" TIMESTAMPTZ(3),
    "reason" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "rollbackOfId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceMatrixVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceMatrixCell" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "originZoneId" UUID NOT NULL,
    "destinationZoneId" UUID NOT NULL,
    "amountMinor" BIGINT NOT NULL,

    CONSTRAINT "PriceMatrixCell_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Quote" (
    "id" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "countryCode" CHAR(2) NOT NULL,
    "cityId" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "type" "OrderType" NOT NULL,
    "fulfilmentMethod" "FulfilmentMethod" NOT NULL,
    "storeId" UUID,
    "request" JSONB NOT NULL,
    "pickup" JSONB,
    "dropoff" JSONB,
    "items" JSONB NOT NULL,
    "lines" JSONB NOT NULL,
    "subtotalMinor" BIGINT NOT NULL,
    "totalMinor" BIGINT NOT NULL,
    "tipMinor" BIGINT NOT NULL DEFAULT 0,
    "distanceMeters" INTEGER,
    "routing" JSONB,
    "pricing" JSONB NOT NULL,
    "parcel" JSONB,
    "ageRestricted" BOOLEAN NOT NULL DEFAULT false,
    "pickupZoneId" UUID,
    "dropoffZoneId" UUID,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Quote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "quoteId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "countryCode" CHAR(2) NOT NULL,
    "cityId" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "type" "OrderType" NOT NULL,
    "fulfilmentMethod" "FulfilmentMethod" NOT NULL,
    "scheduledFor" TIMESTAMPTZ(3),
    "merchantId" UUID,
    "storeId" UUID,
    "fulfilmentStatus" "FulfilmentStatus" NOT NULL DEFAULT 'CREATED',
    "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "assignmentStatus" "AssignmentStatus" NOT NULL DEFAULT 'UNASSIGNED',
    "prescriptionStatus" "PrescriptionStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
    "availabilityConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "pendingCustomerConfirmation" BOOLEAN NOT NULL DEFAULT false,
    "paymentMethod" TEXT NOT NULL,
    "assignedRiderId" UUID,
    "pickupSnapshot" JSONB,
    "dropoffSnapshot" JSONB,
    "lines" JSONB NOT NULL,
    "pricing" JSONB NOT NULL,
    "parcel" JSONB,
    "subtotalMinor" BIGINT NOT NULL,
    "totalMinor" BIGINT NOT NULL,
    "tipMinor" BIGINT NOT NULL DEFAULT 0,
    "pickupZoneId" UUID,
    "dropoffZoneId" UUID,
    "ageCheckRequired" BOOLEAN NOT NULL DEFAULT false,
    "ageCheckedAt" TIMESTAMPTZ(3),
    "ageCheckedBy" UUID,
    "handoverVerifiedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderItem" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "productId" UUID,
    "nameFr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceMinor" BIGINT NOT NULL,
    "options" JSONB NOT NULL,
    "lineTotalMinor" BIGINT NOT NULL,
    "ageRestricted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderEvent" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "machine" "OrderMachine" NOT NULL,
    "actorType" TEXT NOT NULL,
    "actorId" TEXT,
    "fromState" TEXT NOT NULL,
    "toState" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyRecord" (
    "id" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "responseStatus" INTEGER,
    "responseBody" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Merchant_countryCode_status_idx" ON "Merchant"("countryCode", "status");

-- CreateIndex
CREATE INDEX "Store_cityId_status_idx" ON "Store"("cityId", "status");

-- CreateIndex
CREATE INDEX "Store_merchantId_idx" ON "Store"("merchantId");

-- CreateIndex
CREATE INDEX "Store_location_idx" ON "Store" USING GIST ("location");

-- CreateIndex
CREATE INDEX "StoreHours_storeId_weekday_idx" ON "StoreHours"("storeId", "weekday");

-- CreateIndex
CREATE UNIQUE INDEX "StoreException_storeId_date_key" ON "StoreException"("storeId", "date");

-- CreateIndex
CREATE INDEX "Product_storeId_status_idx" ON "Product"("storeId", "status");

-- CreateIndex
CREATE INDEX "ModifierGroup_productId_idx" ON "ModifierGroup"("productId");

-- CreateIndex
CREATE INDEX "Modifier_groupId_idx" ON "Modifier"("groupId");

-- CreateIndex
CREATE INDEX "Address_userId_archivedAt_idx" ON "Address"("userId", "archivedAt");

-- CreateIndex
CREATE INDEX "PriceChange_priceType_status_effectiveFrom_idx" ON "PriceChange"("priceType", "status", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "PriceChange_priceType_scopeLevel_scopeId_service_windowKey__key" ON "PriceChange"("priceType", "scopeLevel", "scopeId", "service", "windowKey", "version");

-- CreateIndex
CREATE UNIQUE INDEX "PriceMatrixVersion_cityId_service_version_key" ON "PriceMatrixVersion"("cityId", "service", "version");

-- CreateIndex
CREATE UNIQUE INDEX "PriceMatrixCell_versionId_originZoneId_destinationZoneId_key" ON "PriceMatrixCell"("versionId", "originZoneId", "destinationZoneId");

-- CreateIndex
CREATE INDEX "Quote_customerId_createdAt_idx" ON "Quote"("customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Order_number_key" ON "Order"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Order_quoteId_key" ON "Order"("quoteId");

-- CreateIndex
CREATE INDEX "Order_customerId_createdAt_idx" ON "Order"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "Order_storeId_fulfilmentStatus_idx" ON "Order"("storeId", "fulfilmentStatus");

-- CreateIndex
CREATE INDEX "Order_cityId_fulfilmentStatus_idx" ON "Order"("cityId", "fulfilmentStatus");

-- CreateIndex
CREATE INDEX "OrderItem_orderId_idx" ON "OrderItem"("orderId");

-- CreateIndex
CREATE INDEX "OrderEvent_orderId_createdAt_idx" ON "OrderEvent"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "IdempotencyRecord_expiresAt_idx" ON "IdempotencyRecord"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyRecord_scope_key_key" ON "IdempotencyRecord"("scope", "key");

-- AddForeignKey
ALTER TABLE "Store" ADD CONSTRAINT "Store_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreHours" ADD CONSTRAINT "StoreHours_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreException" ADD CONSTRAINT "StoreException_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModifierGroup" ADD CONSTRAINT "ModifierGroup_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Modifier" ADD CONSTRAINT "Modifier_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ModifierGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceMatrixCell" ADD CONSTRAINT "PriceMatrixCell_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "PriceMatrixVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderEvent" ADD CONSTRAINT "OrderEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ───────────── Hand-written: governance and immutability ─────────────

-- At most one change waiting for approval per price stream and per matrix (city × service).
CREATE UNIQUE INDEX "PriceChange_one_pending_per_stream_key"
  ON "PriceChange" ("priceType", "scopeLevel", "scopeId", "service", "windowKey") WHERE "status" = 'PENDING_APPROVAL';
CREATE UNIQUE INDEX "PriceMatrixVersion_one_pending_key"
  ON "PriceMatrixVersion" ("cityId", "service") WHERE "status" = 'PENDING_APPROVAL';

-- Price versions are append-only like rule versions: a pending change is decided once, by someone else.
CREATE FUNCTION yetari_price_change_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% is append-only (delete refused)', TG_TABLE_NAME;
  END IF;
  IF OLD."status" <> 'PENDING_APPROVAL' OR NEW."status" = 'PENDING_APPROVAL' THEN
    RAISE EXCEPTION '% is append-only (only a pending change can be decided, once)', TG_TABLE_NAME;
  END IF;
  IF NEW."version" <> OLD."version" OR NEW."reason" <> OLD."reason" OR NEW."createdBy" <> OLD."createdBy"
     OR NEW."createdAt" <> OLD."createdAt" OR NEW."currency" <> OLD."currency"
     OR NEW."effectiveTo" IS DISTINCT FROM OLD."effectiveTo" THEN
    RAISE EXCEPTION '% content is immutable', TG_TABLE_NAME;
  END IF;
  IF NEW."decidedBy" IS NULL OR NEW."decidedBy" = OLD."createdBy" THEN
    RAISE EXCEPTION 'A price change must be decided by a second person';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION yetari_price_change_content_guard() RETURNS trigger AS $$
BEGIN
  IF NEW."priceType" <> OLD."priceType" OR NEW."scopeLevel" <> OLD."scopeLevel" OR NEW."scopeId" <> OLD."scopeId"
     OR NEW."service" <> OLD."service" OR NEW."windowKey" <> OLD."windowKey"
     OR NEW."value" IS DISTINCT FROM OLD."value" OR NEW."timeWindow" IS DISTINCT FROM OLD."timeWindow" THEN
    RAISE EXCEPTION 'PriceChange content is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PriceChange_append_only"
  BEFORE UPDATE OR DELETE ON "PriceChange"
  FOR EACH ROW EXECUTE FUNCTION yetari_price_change_guard();
CREATE TRIGGER "PriceChange_content"
  BEFORE UPDATE ON "PriceChange"
  FOR EACH ROW EXECUTE FUNCTION yetari_price_change_content_guard();

CREATE FUNCTION yetari_matrix_version_content_guard() RETURNS trigger AS $$
BEGIN
  IF NEW."cityId" <> OLD."cityId" OR NEW."service" <> OLD."service" THEN
    RAISE EXCEPTION 'PriceMatrixVersion content is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PriceMatrixVersion_append_only"
  BEFORE UPDATE OR DELETE ON "PriceMatrixVersion"
  FOR EACH ROW EXECUTE FUNCTION yetari_price_change_guard();
CREATE TRIGGER "PriceMatrixVersion_content"
  BEFORE UPDATE ON "PriceMatrixVersion"
  FOR EACH ROW EXECUTE FUNCTION yetari_matrix_version_content_guard();

-- Matrix cells, quotes, order items and order events never change (§2A.6, §5.6, §16.7).
CREATE TRIGGER "PriceMatrixCell_append_only" BEFORE UPDATE OR DELETE ON "PriceMatrixCell"
  FOR EACH ROW EXECUTE FUNCTION yetari_append_only();
CREATE TRIGGER "Quote_append_only" BEFORE UPDATE OR DELETE ON "Quote"
  FOR EACH ROW EXECUTE FUNCTION yetari_append_only();
CREATE TRIGGER "OrderItem_append_only" BEFORE UPDATE OR DELETE ON "OrderItem"
  FOR EACH ROW EXECUTE FUNCTION yetari_append_only();
CREATE TRIGGER "OrderEvent_append_only" BEFORE UPDATE OR DELETE ON "OrderEvent"
  FOR EACH ROW EXECUTE FUNCTION yetari_append_only();
CREATE TRIGGER "OrderEvent_no_truncate" BEFORE TRUNCATE ON "OrderEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION yetari_append_only();

-- Orders are never deleted, and their snapshots never change; only statuses and handover facts do.
CREATE FUNCTION yetari_order_snapshot_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Orders are never deleted';
  END IF;
  IF NEW."number" <> OLD."number" OR NEW."quoteId" <> OLD."quoteId" OR NEW."customerId" <> OLD."customerId"
     OR NEW."countryCode" <> OLD."countryCode" OR NEW."cityId" <> OLD."cityId" OR NEW."currency" <> OLD."currency"
     OR NEW."type" <> OLD."type" OR NEW."fulfilmentMethod" <> OLD."fulfilmentMethod"
     OR NEW."merchantId" IS DISTINCT FROM OLD."merchantId" OR NEW."storeId" IS DISTINCT FROM OLD."storeId"
     OR NEW."pickupSnapshot" IS DISTINCT FROM OLD."pickupSnapshot" OR NEW."dropoffSnapshot" IS DISTINCT FROM OLD."dropoffSnapshot"
     OR NEW."lines" IS DISTINCT FROM OLD."lines" OR NEW."pricing" IS DISTINCT FROM OLD."pricing"
     OR NEW."parcel" IS DISTINCT FROM OLD."parcel" OR NEW."subtotalMinor" <> OLD."subtotalMinor"
     OR NEW."totalMinor" <> OLD."totalMinor" OR NEW."tipMinor" <> OLD."tipMinor"
     OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'Order snapshots are immutable (price changes go through a ChangeRequest)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Order_snapshot_guard" BEFORE UPDATE OR DELETE ON "Order"
  FOR EACH ROW EXECUTE FUNCTION yetari_order_snapshot_guard();

-- Human-readable order numbers.
CREATE SEQUENCE "order_number_seq" START 100000;

-- Sanity checks on amounts and hours.
ALTER TABLE "Product" ADD CONSTRAINT "Product_price_non_negative" CHECK ("priceMinor" >= 0);
ALTER TABLE "PriceMatrixCell" ADD CONSTRAINT "PriceMatrixCell_amount_non_negative" CHECK ("amountMinor" >= 0);
ALTER TABLE "Order" ADD CONSTRAINT "Order_total_non_negative" CHECK ("totalMinor" >= 0 AND "tipMinor" >= 0);
ALTER TABLE "StoreHours" ADD CONSTRAINT "StoreHours_weekday" CHECK ("weekday" BETWEEN 1 AND 7);
ALTER TABLE "ModifierGroup" ADD CONSTRAINT "ModifierGroup_selection" CHECK ("minSelect" >= 0 AND "maxSelect" >= "minSelect" AND "maxSelect" >= 1);

-- Stores and addresses always have a pin: checked at commit, so GeoRepository can set it in the same transaction.
CREATE FUNCTION yetari_require_location() RETURNS trigger AS $$
DECLARE
  missing boolean;
BEGIN
  -- A deferred trigger sees the row as it was when queued; read it again as it is at commit.
  EXECUTE format('SELECT "location" IS NULL FROM %I WHERE "id" = $1', TG_TABLE_NAME) INTO missing USING NEW."id";
  IF missing THEN
    RAISE EXCEPTION '%.location is required', TG_TABLE_NAME;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "Store_location_required" AFTER INSERT OR UPDATE ON "Store"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION yetari_require_location();
CREATE CONSTRAINT TRIGGER "Address_location_required" AFTER INSERT OR UPDATE ON "Address"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION yetari_require_location();
