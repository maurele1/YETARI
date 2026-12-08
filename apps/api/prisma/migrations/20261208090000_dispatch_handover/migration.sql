
-- CreateEnum
CREATE TYPE "RiderApproval" AS ENUM ('APPLIED', 'DOCUMENTS_SUBMITTED', 'TRAINING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'DEACTIVATED');

-- CreateEnum
CREATE TYPE "ContactAccessKind" AS ENUM ('PHONE', 'LOCATION');

-- AlterTable
ALTER TABLE "DispatchOffer" ADD COLUMN     "distanceMeters" INTEGER,
ADD COLUMN     "etaSeconds" INTEGER,
ADD COLUMN     "radiusMeters" INTEGER,
ADD COLUMN     "scoring" JSONB;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "arrivedAtDropoffAt" TIMESTAMPTZ(3),
ADD COLUMN     "arrivedAtPickupAt" TIMESTAMPTZ(3),
ADD COLUMN     "dispatchAttemptAt" TIMESTAMPTZ(3),
ADD COLUMN     "dispatchEscalatedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "RiderProfile" (
    "userId" UUID NOT NULL,
    "status" "RiderApproval" NOT NULL DEFAULT 'APPLIED',
    "statusReason" TEXT,
    "statusChangedBy" UUID,
    "statusChangedAt" TIMESTAMPTZ(3),
    "vehicleType" TEXT NOT NULL DEFAULT 'MOTO',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RiderProfile_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "RiderDocument" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RiderDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerLiveLocation" (
    "orderId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "location" geography(Point, 4326),
    "accuracyMeters" INTEGER,
    "locationAt" TIMESTAMPTZ(3),
    "stoppedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CustomerLiveLocation_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "ContactAccessLog" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "viewerId" UUID NOT NULL,
    "viewerAs" TEXT NOT NULL,
    "kind" "ContactAccessKind" NOT NULL,
    "target" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactAccessLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RiderProfile_status_idx" ON "RiderProfile"("status");

-- CreateIndex
CREATE INDEX "RiderDocument_userId_idx" ON "RiderDocument"("userId");

-- CreateIndex
CREATE INDEX "ContactAccessLog_orderId_createdAt_idx" ON "ContactAccessLog"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "ContactAccessLog_viewerId_createdAt_idx" ON "ContactAccessLog"("viewerId", "createdAt");


-- AddForeignKey
ALTER TABLE "RiderPresence" ADD CONSTRAINT "RiderPresence_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RiderProfile" ADD CONSTRAINT "RiderProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RiderDocument" ADD CONSTRAINT "RiderDocument_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written (CLAUDE.md §11.1, §9): pilot rule "one active delivery per rider".
-- An order holds its rider while ASSIGNED and not finished; a second such order for the same rider is refused by the database.
CREATE UNIQUE INDEX "Order_one_active_delivery_per_rider" ON "Order"("assignedRiderId")
  WHERE "assignmentStatus" = 'ASSIGNED' AND "fulfilmentStatus" NOT IN ('DELIVERED', 'COLLECTED', 'CANCELLED', 'FAILED');

-- Automatic dispatch looks for orders waiting for a rider.
CREATE INDEX "Order_dispatch_queue_idx" ON "Order"("cityId", "assignmentStatus") WHERE "fulfilmentMethod" = 'DELIVERY';

-- Riders who already had an active RIDER membership before approval existed keep working until onboarding (step 1.9) reviews them.
INSERT INTO "RiderProfile" ("userId", "status", "statusReason", "statusChangedAt", "updatedAt")
SELECT DISTINCT m."userId", 'APPROVED'::"RiderApproval", 'Rider active before approval was recorded (step 1.7)', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Membership" m WHERE m."role" = 'RIDER' AND m."status" = 'ACTIVE'
ON CONFLICT DO NOTHING;
