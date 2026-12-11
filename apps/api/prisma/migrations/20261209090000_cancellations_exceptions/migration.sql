
-- CreateEnum
CREATE TYPE "CancellationStage" AS ENUM ('NOT_PLACED', 'BEFORE_ACCEPTANCE', 'PREPARING', 'READY', 'ON_THE_WAY', 'PICKUP_READY', 'PARCEL_BEFORE_PICKUP', 'PARCEL_RIDER_AT_SENDER', 'PARCEL_PICKED_UP');

-- CreateEnum
CREATE TYPE "Fault" AS ENUM ('CUSTOMER', 'MERCHANT', 'RIDER', 'PLATFORM', 'NONE');

-- CreateEnum
CREATE TYPE "SettlementKind" AS ENUM ('CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('REQUESTED', 'APPROVED', 'SUBMITTED', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "IssueStatus" AS ENUM ('OPEN', 'ESCALATED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "IssueOwner" AS ENUM ('CUSTOMER', 'MERCHANT', 'RIDER', 'OPS', 'SUPPORT', 'FINANCE');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "equipment" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "sizeClass" "SizeClass",
ADD COLUMN     "weightGrams" INTEGER;

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "equipment" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "sizeClass" "SizeClass",
ADD COLUMN     "weightGrams" INTEGER;

-- AlterTable
ALTER TABLE "RiderProfile" ADD COLUMN     "equipment" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "OrderCancellation" (
    "orderId" UUID NOT NULL,
    "kind" "SettlementKind" NOT NULL,
    "stage" "CancellationStage" NOT NULL,
    "actorType" TEXT NOT NULL,
    "actorId" UUID,
    "reasonCode" TEXT,
    "reason" TEXT,
    "fault" "Fault" NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "paidMinor" BIGINT NOT NULL,
    "feeMinor" BIGINT NOT NULL,
    "refundMinor" BIGINT NOT NULL,
    "merchantCompMinor" BIGINT NOT NULL,
    "riderCompMinor" BIGINT NOT NULL,
    "riderId" UUID,
    "stockConsumed" BOOLEAN NOT NULL,
    "policy" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderCancellation_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "Refund" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "paymentAttemptId" UUID,
    "amountMinor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'REQUESTED',
    "reason" TEXT NOT NULL,
    "requestedBy" UUID,
    "approvedBy" UUID,
    "approvedByPolicy" BOOLEAN NOT NULL DEFAULT false,
    "providerReference" TEXT,
    "failureReason" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerJournal" (
    "id" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceEventId" TEXT NOT NULL,
    "countryCode" CHAR(2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "orderId" UUID,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerJournal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerEntry" (
    "id" UUID NOT NULL,
    "journalId" UUID NOT NULL,
    "accountId" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderIssue" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "cityId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "status" "IssueStatus" NOT NULL DEFAULT 'OPEN',
    "owner" "IssueOwner" NOT NULL,
    "dueAt" TIMESTAMPTZ(3),
    "step" INTEGER NOT NULL DEFAULT 0,
    "reportedBy" UUID,
    "note" TEXT,
    "data" JSONB,
    "escalatedAt" TIMESTAMPTZ(3),
    "resolvedAt" TIMESTAMPTZ(3),
    "resolvedBy" TEXT,
    "resolution" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OrderIssue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Refund_idempotencyKey_key" ON "Refund"("idempotencyKey");

-- CreateIndex
CREATE INDEX "Refund_orderId_idx" ON "Refund"("orderId");

-- CreateIndex
CREATE INDEX "Refund_status_idx" ON "Refund"("status");

-- CreateIndex
CREATE INDEX "LedgerJournal_orderId_idx" ON "LedgerJournal"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerJournal_purpose_sourceEventId_key" ON "LedgerJournal"("purpose", "sourceEventId");

-- CreateIndex
CREATE INDEX "LedgerEntry_accountId_createdAt_idx" ON "LedgerEntry"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "OrderIssue_cityId_status_idx" ON "OrderIssue"("cityId", "status");

-- CreateIndex
CREATE INDEX "OrderIssue_status_dueAt_idx" ON "OrderIssue"("status", "dueAt");

-- CreateIndex
CREATE INDEX "OrderIssue_orderId_idx" ON "OrderIssue"("orderId");

-- AddForeignKey
ALTER TABLE "OrderCancellation" ADD CONSTRAINT "OrderCancellation_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "LedgerJournal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderIssue" ADD CONSTRAINT "OrderIssue_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ───────────── Hand-written (step 1.7b) ─────────────

-- At most one open (or escalated) issue of a kind per order (§16.27).
CREATE UNIQUE INDEX "OrderIssue_one_open_per_kind" ON "OrderIssue" ("orderId", "kind") WHERE "status" <> 'RESOLVED';

-- Settlements, journals and ledger entries are append-only (§8.1): corrections only by reversal journals.
CREATE TRIGGER "OrderCancellation_append_only" BEFORE UPDATE OR DELETE ON "OrderCancellation"
  FOR EACH ROW EXECUTE FUNCTION yetari_append_only();
CREATE TRIGGER "LedgerJournal_append_only" BEFORE UPDATE OR DELETE ON "LedgerJournal"
  FOR EACH ROW EXECUTE FUNCTION yetari_append_only();
CREATE TRIGGER "LedgerEntry_append_only" BEFORE UPDATE OR DELETE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION yetari_append_only();
CREATE TRIGGER "LedgerJournal_no_truncate" BEFORE TRUNCATE ON "LedgerJournal"
  FOR EACH STATEMENT EXECUTE FUNCTION yetari_append_only();
CREATE TRIGGER "LedgerEntry_no_truncate" BEFORE TRUNCATE ON "LedgerEntry"
  FOR EACH STATEMENT EXECUTE FUNCTION yetari_append_only();

-- Every journal balances to zero, in its own currency, when the transaction commits (§8.1).
CREATE FUNCTION yetari_journal_balanced() RETURNS trigger AS $$
DECLARE
  total bigint;
  wrong int;
BEGIN
  SELECT COALESCE(SUM("amountMinor"), 0) INTO total FROM "LedgerEntry" WHERE "journalId" = NEW."journalId";
  IF total <> 0 THEN
    RAISE EXCEPTION 'Ledger journal % does not balance (%)', NEW."journalId", total;
  END IF;
  SELECT COUNT(*) INTO wrong FROM "LedgerEntry" e JOIN "LedgerJournal" j ON j."id" = e."journalId"
    WHERE e."journalId" = NEW."journalId" AND e."currency" <> j."currency";
  IF wrong > 0 THEN
    RAISE EXCEPTION 'Ledger journal % mixes currencies', NEW."journalId";
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER "LedgerEntry_balanced" AFTER INSERT ON "LedgerEntry"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION yetari_journal_balanced();

-- The vehicle capacity a job needs is part of the order snapshot (§2A.6).
CREATE OR REPLACE FUNCTION yetari_order_snapshot_guard() RETURNS trigger AS $$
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
     OR NEW."sizeClass" IS DISTINCT FROM OLD."sizeClass" OR NEW."weightGrams" IS DISTINCT FROM OLD."weightGrams"
     OR NEW."equipment" IS DISTINCT FROM OLD."equipment"
     OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'Order snapshots are immutable (price changes go through a ChangeRequest)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
