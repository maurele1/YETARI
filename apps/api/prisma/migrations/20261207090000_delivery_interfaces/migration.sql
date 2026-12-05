-- CreateEnum
CREATE TYPE "RiderAvailability" AS ENUM ('OFFLINE', 'ONLINE');

-- CreateEnum
CREATE TYPE "OfferOutcome" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'TIMEOUT', 'INVALIDATED');

-- CreateEnum
CREATE TYPE "HandoverKind" AS ENUM ('DELIVERY', 'PICKUP');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "assignmentVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "estimatedReadyAt" TIMESTAMPTZ(3),
ADD COLUMN     "proofPhotoKey" TEXT;

-- CreateTable
CREATE TABLE "RiderPresence" (
    "userId" UUID NOT NULL,
    "cityId" UUID,
    "availability" "RiderAvailability" NOT NULL DEFAULT 'OFFLINE',
    "location" geography(Point, 4326),
    "accuracyMeters" INTEGER,
    "locationAt" TIMESTAMPTZ(3),
    "availabilityAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RiderPresence_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "DispatchOffer" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "riderId" UUID NOT NULL,
    "assignmentVersion" INTEGER NOT NULL,
    "outcome" "OfferOutcome" NOT NULL DEFAULT 'PENDING',
    "offeredBy" UUID,
    "reason" TEXT,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "respondedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DispatchOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HandoverCode" (
    "orderId" UUID NOT NULL,
    "kind" "HandoverKind" NOT NULL,
    "codeHmac" TEXT NOT NULL,
    "codeEnc" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HandoverCode_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "FavouriteStore" (
    "userId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FavouriteStore_pkey" PRIMARY KEY ("userId","storeId")
);

-- CreateIndex
CREATE INDEX "RiderPresence_cityId_availability_idx" ON "RiderPresence"("cityId", "availability");

-- CreateIndex
CREATE INDEX "DispatchOffer_riderId_outcome_idx" ON "DispatchOffer"("riderId", "outcome");

-- CreateIndex
CREATE INDEX "DispatchOffer_orderId_outcome_idx" ON "DispatchOffer"("orderId", "outcome");

-- AddForeignKey
ALTER TABLE "DispatchOffer" ADD CONSTRAINT "DispatchOffer_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HandoverCode" ADD CONSTRAINT "HandoverCode_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-written (CLAUDE.md §11.1): spatial index for rider positions.
CREATE INDEX "RiderPresence_location_idx" ON "RiderPresence" USING GIST ("location");

-- A rider never holds two offers for the same order at once.
CREATE UNIQUE INDEX "DispatchOffer_one_pending_per_rider_order" ON "DispatchOffer"("orderId", "riderId") WHERE "outcome" = 'PENDING';

-- CreateTable
CREATE TABLE "PushDevice" (
    "token" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "app" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PushDevice_pkey" PRIMARY KEY ("token")
);

-- CreateIndex
CREATE INDEX "PushDevice_userId_idx" ON "PushDevice"("userId");

-- Accent-insensitive search across stores and products (§16.9).
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE FUNCTION yetari_fold(text) RETURNS text AS $$ SELECT lower(public.unaccent('public.unaccent', coalesce($1, ''))) $$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
