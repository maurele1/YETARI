-- Step 1.5: stores and catalogue for all merchant types (§16.15).
-- Generated tables, then a data move (one default variant per existing product),
-- then hand-written checks, partial unique indexes and append-only guards.

-- CreateEnum
CREATE TYPE "StockMovementKind" AS ENUM ('RECEIVED', 'ADJUSTED', 'RESERVED', 'RELEASED', 'SOLD', 'RETURNED');

-- CreateEnum
CREATE TYPE "ModerationStatus" AS ENUM ('NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ProductReportStatus" AS ENUM ('OPEN', 'DISMISSED', 'ACTIONED');

-- CreateEnum
CREATE TYPE "OrderItemStatus" AS ENUM ('ACTIVE', 'REMOVED', 'SUBSTITUTED');

-- CreateEnum
CREATE TYPE "MissingItemAction" AS ENUM ('SUBSTITUTE', 'REMOVE', 'CANCEL');

-- CreateEnum
CREATE TYPE "ChangeRequestStatus" AS ENUM ('PENDING', 'RESOLVED', 'VOID');

-- AlterEnum
ALTER TYPE "LegalDocumentKind" ADD VALUE 'MERCHANT_TERMS';

-- AlterTable
ALTER TABLE "Merchant" ADD COLUMN     "termsAcceptedAt" TIMESTAMPTZ(3),
ADD COLUMN     "termsAcceptedBy" UUID,
ADD COLUMN     "termsDocumentId" UUID;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "adjustmentsMinor" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "missingItemDefault" "MissingItemAction" NOT NULL DEFAULT 'REMOVE';

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "replacesItemId" UUID,
ADD COLUMN     "status" "OrderItemStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "variant" JSONB,
ADD COLUMN     "variantId" UUID,
ADD COLUMN     "position" INTEGER;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "brand" TEXT,
ADD COLUMN     "itemClass" TEXT,
ADD COLUMN     "moderationNote" TEXT,
ADD COLUMN     "moderationStatus" "ModerationStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
ADD COLUMN     "optionTypes" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "unpublishedAt" TIMESTAMPTZ(3),
ADD COLUMN     "unpublishedReason" TEXT;

-- AlterTable
ALTER TABLE "Store" ADD COLUMN     "coverId" UUID,
ADD COLUMN     "hideOutOfStock" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "logoId" UUID,
ADD COLUMN     "returnPolicyEn" TEXT,
ADD COLUMN     "returnPolicyFr" TEXT,
ADD COLUMN     "returnWindowDays" INTEGER,
ADD COLUMN     "servedZoneIds" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "verifiedAt" TIMESTAMPTZ(3),
ADD COLUMN     "verifiedBy" UUID;

-- CreateTable
CREATE TABLE "Variant" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "sku" TEXT NOT NULL,
    "barcode" TEXT,
    "options" JSONB NOT NULL DEFAULT '{}',
    "optionsKey" TEXT NOT NULL,
    "priceMinor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "salePriceMinor" BIGINT,
    "saleStartsAt" TIMESTAMPTZ(3),
    "saleEndsAt" TIMESTAMPTZ(3),
    "photoId" UUID,
    "trackInventory" BOOLEAN NOT NULL DEFAULT false,
    "inStock" BOOLEAN NOT NULL DEFAULT true,
    "stockQuantity" INTEGER NOT NULL DEFAULT 0,
    "lowStockThreshold" INTEGER,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Variant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VariantPriceHistory" (
    "id" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "priceMinor" BIGINT NOT NULL,
    "salePriceMinor" BIGINT,
    "saleStartsAt" TIMESTAMPTZ(3),
    "saleEndsAt" TIMESTAMPTZ(3),
    "actorId" UUID,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VariantPriceHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "kind" "StockMovementKind" NOT NULL,
    "delta" INTEGER NOT NULL,
    "units" INTEGER NOT NULL,
    "reason" TEXT,
    "orderId" UUID,
    "actorId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockAlert" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "threshold" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMPTZ(3),

    CONSTRAINT "StockAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaAsset" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "status" "ModerationStatus" NOT NULL,
    "keyThumb" TEXT NOT NULL,
    "keyMedium" TEXT NOT NULL,
    "keyLarge" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "uploadedBy" UUID,
    "reviewedBy" UUID,
    "reviewedAt" TIMESTAMPTZ(3),
    "rejectReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductPhoto" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "mediaId" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ProductPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductReport" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "reporterId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "status" "ProductReportStatus" NOT NULL DEFAULT 'OPEN',
    "handledBy" UUID,
    "handledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreCategory" (
    "key" TEXT NOT NULL,
    "nameFr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "merchantTypes" "MerchantType"[] DEFAULT ARRAY[]::"MerchantType"[],
    "position" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StoreCategory_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "ChangeRequest" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "orderItemId" UUID NOT NULL,
    "status" "ChangeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "substituteVariantId" UUID,
    "substituteQuantity" INTEGER,
    "substitute" JSONB,
    "note" TEXT,
    "defaultAction" "MissingItemAction" NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "outcome" "MissingItemAction",
    "decidedByType" TEXT,
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "amountDeltaMinor" BIGINT NOT NULL DEFAULT 0,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Variant_storeId_barcode_idx" ON "Variant"("storeId", "barcode");

-- CreateIndex
CREATE UNIQUE INDEX "Variant_productId_optionsKey_key" ON "Variant"("productId", "optionsKey");

-- CreateIndex
CREATE UNIQUE INDEX "Variant_storeId_sku_key" ON "Variant"("storeId", "sku");

-- CreateIndex
CREATE INDEX "VariantPriceHistory_variantId_createdAt_idx" ON "VariantPriceHistory"("variantId", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_variantId_createdAt_idx" ON "StockMovement"("variantId", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_orderId_idx" ON "StockMovement"("orderId");

-- CreateIndex
CREATE INDEX "StockAlert_storeId_resolvedAt_idx" ON "StockAlert"("storeId", "resolvedAt");

-- CreateIndex
CREATE INDEX "MediaAsset_storeId_status_idx" ON "MediaAsset"("storeId", "status");

-- CreateIndex
CREATE INDEX "MediaAsset_status_createdAt_idx" ON "MediaAsset"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProductPhoto_productId_position_key" ON "ProductPhoto"("productId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "ProductPhoto_productId_mediaId_key" ON "ProductPhoto"("productId", "mediaId");

-- CreateIndex
CREATE INDEX "ProductReport_status_createdAt_idx" ON "ProductReport"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ProductReport_productId_idx" ON "ProductReport"("productId");

-- CreateIndex
CREATE INDEX "ChangeRequest_orderId_idx" ON "ChangeRequest"("orderId");

-- CreateIndex
CREATE INDEX "ChangeRequest_status_expiresAt_idx" ON "ChangeRequest"("status", "expiresAt");

-- AddForeignKey
ALTER TABLE "Merchant" ADD CONSTRAINT "Merchant_termsDocumentId_fkey" FOREIGN KEY ("termsDocumentId") REFERENCES "LegalDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Store" ADD CONSTRAINT "Store_logoId_fkey" FOREIGN KEY ("logoId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Store" ADD CONSTRAINT "Store_coverId_fkey" FOREIGN KEY ("coverId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Variant" ADD CONSTRAINT "Variant_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Variant" ADD CONSTRAINT "Variant_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Variant" ADD CONSTRAINT "Variant_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VariantPriceHistory" ADD CONSTRAINT "VariantPriceHistory_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAlert" ADD CONSTRAINT "StockAlert_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPhoto" ADD CONSTRAINT "ProductPhoto_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPhoto" ADD CONSTRAINT "ProductPhoto_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductReport" ADD CONSTRAINT "ProductReport_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_replacesItemId_fkey" FOREIGN KEY ("replacesItemId") REFERENCES "OrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ───────── Data move: every existing product gets its default variant ─────────
INSERT INTO "Variant" ("id", "productId", "storeId", "sku", "optionsKey", "priceMinor", "currency", "inStock", "isDefault", "updatedAt")
SELECT gen_random_uuid(), p."id", p."storeId", 'P-' || upper(substr(replace(p."id"::text, '-', ''), 1, 10)), '', p."priceMinor", p."currency", p."inStock", true, CURRENT_TIMESTAMP
FROM "Product" p;

INSERT INTO "VariantPriceHistory" ("id", "variantId", "priceMinor", "reason")
SELECT gen_random_uuid(), v."id", v."priceMinor", 'migrated' FROM "Variant" v;

-- Order items stay immutable except their status (a missing item is REMOVED or SUBSTITUTED through a
-- ChangeRequest, §2A.5–6). The old guard is replaced; the one-off variant fill runs in between.
DROP TRIGGER "OrderItem_append_only" ON "OrderItem";
UPDATE "OrderItem" oi SET "variantId" = v."id" FROM "Variant" v WHERE v."productId" = oi."productId" AND v."isDefault";
-- Existing lines keep the order they were written in.
UPDATE "OrderItem" oi SET "position" = n.pos FROM (SELECT "id", (row_number() OVER (PARTITION BY "orderId" ORDER BY ctid))::int - 1 AS pos FROM "OrderItem") n WHERE n."id" = oi."id";
ALTER TABLE "OrderItem" ALTER COLUMN "position" SET NOT NULL;
DROP INDEX "OrderItem_orderId_idx";
CREATE UNIQUE INDEX "OrderItem_orderId_position_key" ON "OrderItem"("orderId", "position");
CREATE FUNCTION yetari_order_item_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'OrderItem is append-only (delete refused)';
  END IF;
  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status')
     OR OLD."status" <> 'ACTIVE' OR NEW."status" = 'ACTIVE' THEN
    RAISE EXCEPTION 'OrderItem snapshots are immutable (only an active item can be marked removed or substituted)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "OrderItem_guard" BEFORE UPDATE OR DELETE ON "OrderItem"
  FOR EACH ROW EXECUTE FUNCTION yetari_order_item_guard();
CREATE TRIGGER "OrderItem_no_truncate" BEFORE TRUNCATE ON "OrderItem"
  FOR EACH STATEMENT EXECUTE FUNCTION yetari_append_only();

-- The approved total never changes; accepted changes are recorded as adjustments, and what is due can't go negative.
ALTER TABLE "Order" ADD CONSTRAINT "Order_amount_due_non_negative" CHECK ("totalMinor" + "adjustmentsMinor" >= 0);

ALTER TABLE "Product" DROP COLUMN "inStock", DROP COLUMN "priceMinor";

-- ───────── Store categories (§16.15): editable list, seeded with the spec's list ─────────
INSERT INTO "StoreCategory" ("key", "nameFr", "nameEn", "merchantTypes", "position", "updatedAt") VALUES
  ('restaurants', 'Restaurants', 'Restaurants', ARRAY['RESTAURANT']::"MerchantType"[], 0, CURRENT_TIMESTAMP),
  ('supermarche', 'Supermarché / Épicerie', 'Supermarket / Grocery', ARRAY['GROCERY']::"MerchantType"[], 1, CURRENT_TIMESTAMP),
  ('mode', 'Mode', 'Fashion', ARRAY['SHOP']::"MerchantType"[], 2, CURRENT_TIMESTAMP),
  ('beaute', 'Beauté & cosmétiques', 'Beauty & cosmetics', ARRAY['SHOP']::"MerchantType"[], 3, CURRENT_TIMESTAMP),
  ('electronique', 'Électronique & téléphones', 'Electronics & phones', ARRAY['SHOP']::"MerchantType"[], 4, CURRENT_TIMESTAMP),
  ('maison', 'Maison & cuisine', 'Home & kitchen', ARRAY['SHOP']::"MerchantType"[], 5, CURRENT_TIMESTAMP),
  ('bebe', 'Bébé & enfants', 'Baby & kids', ARRAY['SHOP']::"MerchantType"[], 6, CURRENT_TIMESTAMP),
  ('quincaillerie', 'Quincaillerie', 'Hardware', ARRAY['SHOP']::"MerchantType"[], 7, CURRENT_TIMESTAMP),
  ('sport', 'Sport', 'Sport', ARRAY['SHOP']::"MerchantType"[], 8, CURRENT_TIMESTAMP),
  ('librairie', 'Librairie & fournitures', 'Books & stationery', ARRAY['SHOP']::"MerchantType"[], 9, CURRENT_TIMESTAMP),
  ('pharmacie', 'Pharmacie', 'Pharmacy', ARRAY['PHARMACY']::"MerchantType"[], 10, CURRENT_TIMESTAMP),
  ('autres', 'Autres', 'Others', ARRAY[]::"MerchantType"[], 11, CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;
-- Categories already used by stores stay valid until renamed by an admin.
INSERT INTO "StoreCategory" ("key", "nameFr", "nameEn", "position", "updatedAt")
SELECT DISTINCT s."category", s."category", s."category", 99, CURRENT_TIMESTAMP FROM "Store" s
ON CONFLICT DO NOTHING;
ALTER TABLE "Store" ADD CONSTRAINT "Store_category_fkey" FOREIGN KEY ("category") REFERENCES "StoreCategory"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────── Store page ─────────
ALTER TABLE "Store" ADD CONSTRAINT "Store_returnWindowDays_check" CHECK ("returnWindowDays" IS NULL OR "returnWindowDays" >= 0);

-- ───────── Variants and prices ─────────
ALTER TABLE "Variant" ADD CONSTRAINT "Variant_price_check" CHECK ("priceMinor" >= 0);
-- A sale price is lower than the price and has a start; it ends after it starts.
ALTER TABLE "Variant" ADD CONSTRAINT "Variant_sale_check" CHECK (
  "salePriceMinor" IS NULL
  OR ("salePriceMinor" >= 0 AND "salePriceMinor" < "priceMinor" AND "saleStartsAt" IS NOT NULL AND ("saleEndsAt" IS NULL OR "saleEndsAt" > "saleStartsAt"))
);
ALTER TABLE "Variant" ADD CONSTRAINT "Variant_stock_check" CHECK ("stockQuantity" >= 0);
ALTER TABLE "Variant" ADD CONSTRAINT "Variant_lowStock_check" CHECK ("lowStockThreshold" IS NULL OR "lowStockThreshold" >= 0);
CREATE UNIQUE INDEX "Variant_one_default" ON "Variant" ("productId") WHERE "isDefault";
CREATE UNIQUE INDEX "Variant_store_barcode_unique" ON "Variant" ("storeId", "barcode") WHERE "barcode" IS NOT NULL AND "archivedAt" IS NULL;

-- Price history is never edited. Rows go only with their variant, and a product can be deleted only if it was never ordered.
CREATE TRIGGER "VariantPriceHistory_append_only"
  BEFORE UPDATE ON "VariantPriceHistory"
  FOR EACH ROW EXECUTE FUNCTION yetari_append_only();
CREATE TRIGGER "VariantPriceHistory_no_truncate"
  BEFORE TRUNCATE ON "VariantPriceHistory"
  FOR EACH STATEMENT EXECUTE FUNCTION yetari_append_only();

-- ───────── Stock (§16.15): append-only movements; quantity = sum of deltas ─────────
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_shape_check" CHECK (
  "units" > 0 AND CASE "kind"
    WHEN 'RECEIVED' THEN "delta" = "units"
    WHEN 'RETURNED' THEN "delta" = "units"
    WHEN 'RELEASED' THEN "delta" = "units"
    WHEN 'RESERVED' THEN "delta" = -"units"
    WHEN 'SOLD' THEN "delta" = 0
    WHEN 'ADJUSTED' THEN "delta" <> 0 AND abs("delta") = "units" AND "reason" IS NOT NULL AND length(btrim("reason")) > 0
  END
);
CREATE TRIGGER "StockMovement_append_only"
  BEFORE UPDATE OR DELETE ON "StockMovement"
  FOR EACH ROW EXECUTE FUNCTION yetari_append_only();
CREATE TRIGGER "StockMovement_no_truncate"
  BEFORE TRUNCATE ON "StockMovement"
  FOR EACH STATEMENT EXECUTE FUNCTION yetari_append_only();

-- At commit, the cached quantity must equal the sum of the movements (re-read: the queued row may be stale).
CREATE FUNCTION yetari_stock_in_sync() RETURNS trigger AS $$
DECLARE cached integer; total integer;
BEGIN
  SELECT "stockQuantity" INTO cached FROM "Variant" WHERE "id" = NEW."variantId";
  SELECT COALESCE(sum("delta"), 0) INTO total FROM "StockMovement" WHERE "variantId" = NEW."variantId";
  IF cached IS DISTINCT FROM total THEN
    RAISE EXCEPTION 'Variant % stockQuantity % differs from movements %', NEW."variantId", cached, total;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER "StockMovement_in_sync"
  AFTER INSERT ON "StockMovement" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION yetari_stock_in_sync();

CREATE FUNCTION yetari_variant_stock_in_sync() RETURNS trigger AS $$
DECLARE cached integer; total integer;
BEGIN
  SELECT "stockQuantity" INTO cached FROM "Variant" WHERE "id" = NEW."id";
  IF cached IS NULL THEN RETURN NULL; END IF;
  SELECT COALESCE(sum("delta"), 0) INTO total FROM "StockMovement" WHERE "variantId" = NEW."id";
  IF cached <> total THEN
    RAISE EXCEPTION 'Variant % stockQuantity % differs from movements %', NEW."id", cached, total;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER "Variant_stock_in_sync"
  AFTER INSERT OR UPDATE OF "stockQuantity" ON "Variant" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION yetari_variant_stock_in_sync();

CREATE UNIQUE INDEX "StockAlert_one_open" ON "StockAlert" ("variantId") WHERE "resolvedAt" IS NULL;

-- ───────── Photos (§16.15): up to 8 per product ─────────
ALTER TABLE "ProductPhoto" ADD CONSTRAINT "ProductPhoto_position_check" CHECK ("position" BETWEEN 0 AND 7);

-- ───────── Missing items (§16.15): one open request per order line ─────────
CREATE UNIQUE INDEX "ChangeRequest_one_pending" ON "ChangeRequest" ("orderItemId") WHERE "status" = 'PENDING';
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_quantity_check" CHECK ("substituteQuantity" IS NULL OR "substituteQuantity" > 0);
