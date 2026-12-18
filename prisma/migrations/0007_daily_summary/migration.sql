-- CreateEnum
CREATE TYPE "DailyStatus" AS ENUM ('pending', 'preparing', 'sending', 'retry', 'sent', 'skipped', 'failed', 'unknown');

-- CreateTable
CREATE TABLE "daily_subscription" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "recipient" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "zone" TEXT NOT NULL DEFAULT 'UTC',
    "localTime" TEXT NOT NULL DEFAULT '08:00',
    "nextRunAt" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "daily_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_delivery" (
    "id" SERIAL NOT NULL,
    "subscriptionId" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "reportDate" DATE NOT NULL,
    "status" "DailyStatus" NOT NULL DEFAULT 'pending',
    "leaseUntil" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastErrorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "parts" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "partCount" INTEGER NOT NULL DEFAULT 0,
    "sentParts" INTEGER NOT NULL DEFAULT 0,
    "claim" TEXT,

    CONSTRAINT "daily_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "daily_subscription_enabled_nextRunAt_idx" ON "daily_subscription"("enabled", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "daily_subscription_userId_projectId_key" ON "daily_subscription"("userId", "projectId");

-- CreateIndex
CREATE INDEX "daily_delivery_status_nextAttemptAt_idx" ON "daily_delivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "daily_delivery_status_leaseUntil_idx" ON "daily_delivery"("status", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "daily_delivery_subscriptionId_reportDate_key" ON "daily_delivery"("subscriptionId", "reportDate");

-- AddForeignKey
ALTER TABLE "daily_subscription" ADD CONSTRAINT "daily_subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_subscription" ADD CONSTRAINT "daily_subscription_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_delivery" ADD CONSTRAINT "daily_delivery_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "daily_subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
