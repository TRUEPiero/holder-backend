-- AlterTable
ALTER TABLE "assistant_preference" ADD COLUMN     "quietEnabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "assistant_delivery" (
    "id" TEXT NOT NULL,
    "profileId" INTEGER NOT NULL,
    "event" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "nextAt" TIMESTAMP(3) NOT NULL,
    "leaseUntil" TIMESTAMP(3),
    "claim" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_quota" (
    "userId" INTEGER NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "windowEnd" TIMESTAMP(3) NOT NULL,
    "slot" INTEGER NOT NULL,
    "deliveryId" TEXT NOT NULL,

    CONSTRAINT "assistant_quota_pkey" PRIMARY KEY ("userId","windowStart","slot")
);

-- CreateIndex
CREATE INDEX "assistant_delivery_state_nextAt_priority_idx" ON "assistant_delivery"("state", "nextAt", "priority");

-- CreateIndex
CREATE INDEX "assistant_delivery_state_leaseUntil_idx" ON "assistant_delivery"("state", "leaseUntil");

-- CreateIndex
CREATE INDEX "assistant_delivery_createdAt_idx" ON "assistant_delivery"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_delivery_profileId_event_key" ON "assistant_delivery"("profileId", "event");

-- CreateIndex
CREATE INDEX "assistant_quota_userId_windowEnd_idx" ON "assistant_quota"("userId", "windowEnd");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_quota_deliveryId_windowStart_key" ON "assistant_quota"("deliveryId", "windowStart");

-- AddForeignKey
ALTER TABLE "assistant_delivery" ADD CONSTRAINT "assistant_delivery_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "assistant_project_preference"("id") ON DELETE CASCADE ON UPDATE CASCADE;
